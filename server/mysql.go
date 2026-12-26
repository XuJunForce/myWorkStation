package main

import (
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/go-sql-driver/mysql"
)

// One private server per locked data directory. No TCP listener, global
// configuration files, system databases or credentials from the environment.
type workspaceDB struct{ *sql.DB }

func mysqlBinary() (string, error) {
	if path := os.Getenv("MWS_MYSQLD"); path != "" {
		return exec.LookPath(path)
	}
	for _, path := range []string{".tools/mysql/mysqld", "/opt/homebrew/opt/mysql@8.4/bin/mysqld", "/usr/local/opt/mysql@8.4/bin/mysqld", "mysqld", "/usr/sbin/mysqld"} {
		if bin, err := exec.LookPath(path); err == nil {
			return filepath.Abs(bin)
		}
	}
	return "", errors.New("未找到 MySQL 8.4，请安装 mysql@8.4 或指定 MWS_MYSQLD")
}

func startWorkspaceDB(root string) (*workspaceDB, func(), error) {
	bin, err := mysqlBinary()
	if err != nil {
		return nil, nil, err
	}
	base := filepath.Join(root, "mysql")
	if err = os.MkdirAll(base, 0700); err != nil {
		return nil, nil, err
	}
	logFile, err := os.OpenFile(filepath.Join(base, "server.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
	if err != nil {
		return nil, nil, err
	}
	defer logFile.Close()
	dir := filepath.Join(base, "instance")
	keyPath := filepath.Join(base, "password")
	if _, err = os.Stat(dir); os.IsNotExist(err) {
		if _, e := os.Stat(keyPath); !os.IsNotExist(e) {
			return nil, nil, errors.New("MySQL 数据目录缺失，请从备份恢复 data/mysql")
		}
		stage, e := os.MkdirTemp(base, "init-")
		if e != nil {
			return nil, nil, e
		}
		init := managedServiceCommand(bin, "--no-defaults", "--initialize-insecure", "--datadir="+stage)
		init.Stdout, init.Stderr = logFile, logFile
		if e = init.Run(); e != nil {
			return nil, nil, fmt.Errorf("MySQL 初始化失败，请查看 %s: %w", logFile.Name(), e)
		}
		if e = os.Rename(stage, dir); e != nil {
			return nil, nil, e
		}
	} else if err != nil {
		return nil, nil, err
	}
	// Keep Unix socket paths short even for deeply nested workspaces.
	run, err := os.MkdirTemp("/tmp", "mws-mysql-")
	if err != nil {
		return nil, nil, err
	}
	sock := filepath.Join(run, "mysql.sock")
	cmd := managedServiceCommand(bin, "--no-defaults", "--datadir="+dir, "--socket="+sock, "--pid-file="+filepath.Join(run, "mysql.pid"), "--skip-networking", "--mysqlx=OFF", "--skip-log-bin", "--secure-file-priv=NULL", "--max-allowed-packet=256M")
	cmd.Stdout, cmd.Stderr = logFile, logFile
	if err = cmd.Start(); err != nil {
		os.Remove(run)
		return nil, nil, err
	}
	done := make(chan struct{})
	go func() { _ = cmd.Wait(); close(done) }()
	var conn *sql.DB
	stop := func() {
		if conn != nil {
			conn.Close()
		}
		_ = cmd.Process.Signal(os.Interrupt)
		<-done
		_ = os.Remove(run)
	}
	ready := false
	defer func() {
		if !ready {
			stop()
		}
	}()
	password, err := os.ReadFile(keyPath)
	if os.IsNotExist(err) {
		password = []byte(memberToken())
		if err = atomicWrite(base, "password", password); err != nil {
			return nil, nil, err
		}
	} else if err != nil {
		return nil, nil, err
	}
	if _, e := hex.DecodeString(string(password)); e != nil || len(password) != 64 {
		return nil, nil, errors.New("MySQL 本地凭据无效")
	}
	connect := func(pass, db string) (*sql.DB, error) {
		cfg := mysql.NewConfig()
		cfg.Net, cfg.Addr, cfg.User, cfg.Passwd, cfg.DBName = "unix", sock, "root", pass, db
		cfg.Timeout, cfg.ReadTimeout, cfg.WriteTimeout = 2*time.Second, 30*time.Second, 30*time.Second
		cfg.MaxAllowedPacket = 0
		driver, e := mysql.NewConnector(cfg)
		if e != nil {
			return nil, e
		}
		dbconn := sql.OpenDB(driver)
		dbconn.SetMaxOpenConns(6)
		return dbconn, nil
	}
	conn, err = connect(string(password), "")
	if err != nil {
		return nil, nil, err
	}
	deadline := time.Now().Add(time.Minute)
	for {
		select {
		case <-done:
			return nil, nil, fmt.Errorf("MySQL 启动失败，请查看 %s", logFile.Name())
		case <-time.After(150 * time.Millisecond):
		}
		if time.Now().After(deadline) {
			return nil, nil, fmt.Errorf("MySQL 启动超时，请查看 %s", logFile.Name())
		}
		if _, e := os.Stat(sock); e != nil {
			continue
		}
		err = conn.Ping()
		if err == nil {
			break
		}
		var auth *mysql.MySQLError
		if errors.As(err, &auth) && auth.Number == 1045 {
			// Only a newly initialized instance accepts the blank bootstrap password.
			bootstrap, e := connect("", "")
			if e != nil {
				return nil, nil, e
			}
			_, e = bootstrap.Exec("ALTER USER CURRENT_USER() IDENTIFIED BY '" + string(password) + "'")
			bootstrap.Close()
			if e != nil {
				return nil, nil, errors.New("无法设置 MySQL 本地凭据，请检查数据目录与备份")
			}
			break
		}
	}
	if _, err = conn.Exec("CREATE DATABASE IF NOT EXISTS workstation CHARACTER SET utf8mb4"); err != nil {
		return nil, nil, err
	}
	conn.Close()
	conn, err = connect(string(password), "workstation")
	if err != nil {
		return nil, nil, err
	}
	db := &workspaceDB{conn}
	if err = db.migrate(root); err != nil {
		return nil, nil, fmt.Errorf("MySQL 导入失败: %w", err)
	}
	ready = true
	return db, stop, nil
}

const saveDocumentSQL = "INSERT INTO workspace_documents (name,body) VALUES (?,?) ON DUPLICATE KEY UPDATE body=VALUES(body)"

// Only isolated tests use the legacy file writer. Production never falls back
// to stale files if MySQL becomes unavailable.
func (db *workspaceDB) read(root, name string) ([]byte, error) {
	if db == nil {
		return os.ReadFile(filepath.Join(root, name))
	}
	var b []byte
	err := db.QueryRow("SELECT body FROM workspace_documents WHERE name=?", name).Scan(&b)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, os.ErrNotExist
	}
	return b, err
}
func (db *workspaceDB) save(root, name string, b []byte) error {
	if db == nil {
		return atomicWrite(root, name, b)
	}
	_, err := db.Exec(saveDocumentSQL, name, b)
	return err
}

func (db *workspaceDB) migrate(root string) error {
	for _, stmt := range []string{
		"CREATE TABLE IF NOT EXISTS workspace_documents (name VARCHAR(128) PRIMARY KEY,body LONGBLOB NOT NULL) ENGINE=InnoDB",
		"CREATE TABLE IF NOT EXISTS monitor_history (seq BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,resolution VARCHAR(4) NOT NULL,day_key DATE NOT NULL,imported_at DATETIME NULL,samples LONGBLOB NOT NULL,INDEX by_day(resolution,day_key,seq)) ENGINE=InnoDB",
	} {
		if _, err := db.Exec(stmt); err != nil {
			return err
		}
	}
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var version int
	if err = tx.QueryRow("SELECT COUNT(*) FROM workspace_documents WHERE name='migration-v1'").Scan(&version); err != nil || version != 0 {
		return err
	}
	names := []string{"agents.json", "monitor.json", "monitor-views.json"}
	for i := 0; i < len(names); i++ {
		name := names[i]
		b, e := os.ReadFile(filepath.Join(root, name))
		if os.IsNotExist(e) && i < 3 {
			continue
		}
		if e != nil {
			return e
		}
		var target any
		var agent agentWorkspaceDisk
		var board MonitorBoard
		switch name {
		case "agents.json":
			target = &agent
		case "monitor.json":
			target = &board
		case "monitor-views.json":
			target = &[]MonitorView{}
		default:
			target = &[]AgentMessage{}
		}
		if e = json.Unmarshal(b, target); e != nil {
			return fmt.Errorf("%s: %w", name, e)
		}
		if name == "agents.json" && agent.Version != 1 || name == "monitor.json" && (board.Version != 1 || len(board.Groups) == 0 && len(board.Widgets) > 0) {
			return fmt.Errorf("不支持的版本: %s", name)
		}
		if agent.ArchiveFile != "" {
			if !agentArchiveName.MatchString(agent.ArchiveFile) {
				return errors.New("无效的消息归档路径")
			}
			names = append(names, agent.ArchiveFile)
		}
		if _, e = tx.Exec(saveDocumentSQL, name, b); e != nil {
			return e
		}
	}
	for res := range historyBuckets {
		dir := filepath.Join(root, "monitor-history", res)
		files, e := os.ReadDir(dir)
		if os.IsNotExist(e) {
			continue
		}
		if e != nil {
			return e
		}
		for _, f := range files {
			day, ok := strings.CutSuffix(f.Name(), ".jsonl")
			if !ok {
				continue
			}
			if _, e = time.Parse("2006-01-02", day); e != nil {
				return e
			}
			raw, e := os.ReadFile(filepath.Join(dir, f.Name()))
			if e != nil {
				return e
			}
			if _, e = tx.Exec("INSERT INTO monitor_history(resolution,day_key,samples,imported_at) VALUES(?,?,?,NOW())", res, day, raw); e != nil {
				return e
			}
		}
	}
	if _, err = tx.Exec(saveDocumentSQL, "migration-v1", []byte("1")); err != nil {
		return err
	}
	return tx.Commit()
}

const insertSamplesSQL = "INSERT INTO monitor_history(resolution,day_key,samples) VALUES(?,?,?)"

func (db *workspaceDB) readSamples(res, day string) ([]HistoryPoint, error) {
	rows, err := db.Query("SELECT samples FROM monitor_history WHERE resolution=? AND day_key=? ORDER BY seq", res, day)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var data strings.Builder
	for rows.Next() {
		var block []byte
		if err = rows.Scan(&block); err != nil {
			return nil, err
		}
		data.Write(block)
		if len(block) > 0 && block[len(block)-1] != '\n' {
			data.WriteByte('\n')
		}
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}
	if data.Len() == 0 {
		return nil, os.ErrNotExist
	}
	return decodeSamples(strings.NewReader(data.String()))
}

// Both resolutions must commit before old raw samples can expire.
func (h *MonitorHistory) compactSQL(now time.Time, today string) error {
	rows, err := h.db.Query("SELECT day_key FROM monitor_history WHERE day_key < ? GROUP BY day_key HAVING SUM(resolution='raw')>0 AND COUNT(DISTINCT resolution)<3", today)
	if err != nil {
		return err
	}
	var days []string
	for rows.Next() {
		var day string
		if err = rows.Scan(&day); err != nil {
			rows.Close()
			return err
		}
		days = append(days, day)
	}
	rows.Close()
	if err = rows.Err(); err != nil {
		return err
	}
	for _, day := range days {
		raw, e := h.db.readSamples("raw", day)
		if e != nil {
			return e
		}
		five := aggregate(raw, historyBuckets["5m"])
		tx, e := h.db.Begin()
		if e != nil {
			return e
		}
		for res, points := range map[string][]HistoryPoint{"5m": five, "1h": aggregate(five, historyBuckets["1h"])} {
			var buf strings.Builder
			enc := json.NewEncoder(&buf)
			for _, pt := range points {
				if e = enc.Encode(pt); e != nil {
					tx.Rollback()
					return e
				}
			}
			if _, e = tx.Exec("DELETE FROM monitor_history WHERE resolution=? AND day_key=?", res, day); e == nil {
				_, e = tx.Exec(insertSamplesSQL, res, day, buf.String())
			}
			if e != nil {
				tx.Rollback()
				return e
			}
			h.forget(h.path(res, day))
		}
		if e = tx.Commit(); e != nil {
			return e
		}
	}
	for res, n := range map[string]int{"raw": historyRawDays, "5m": history5mDays, "1h": history1hDays} {
		cutoff := historyDay(now.AddDate(0, 0, -n))
		if _, err = h.db.Exec("DELETE FROM monitor_history WHERE resolution=? AND day_key<? AND (imported_at IS NULL OR imported_at<DATE_SUB(NOW(), INTERVAL 14 DAY))", res, cutoff); err != nil {
			return err
		}
	}
	return nil
}
