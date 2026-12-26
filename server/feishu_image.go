package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"time"
)

const maxFeishuImageSize = 20 << 20

var feishuMediaToken = regexp.MustCompile(`^[A-Za-z0-9]{8,80}$`)
var sharedAddressRange = netip.MustParsePrefix("100.64.0.0/10")

func feishuImageURL(u *url.URL) bool {
	if u == nil || u.Scheme != "https" || u.User != nil || (u.Port() != "" && u.Port() != "443") {
		return false
	}
	host := strings.ToLower(u.Hostname())
	for _, domain := range []string{"feishu.cn", "larksuite.com"} {
		if host == domain || strings.HasSuffix(host, "."+domain) {
			return true
		}
	}
	return false
}

var feishuImageClient = &http.Client{
	Transport: &http.Transport{DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
		host, port, err := net.SplitHostPort(addr)
		if err != nil {
			return nil, err
		}
		addresses, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
		if err != nil {
			return nil, err
		}
		var dialer net.Dialer
		for _, ip := range addresses {
			ip = ip.Unmap()
			if ip.IsGlobalUnicast() && !ip.IsPrivate() && !sharedAddressRange.Contains(ip) {
				if conn, dialErr := dialer.DialContext(ctx, network, net.JoinHostPort(ip.String(), port)); dialErr == nil {
					return conn, nil
				}
			}
		}
		return nil, errors.New("无法连接飞书图片服务")
	}},
	CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if len(via) >= 5 || !feishuImageURL(req.URL) {
			return errors.New("飞书图片地址无效")
		}
		// The previous URL can contain a short-lived download code.
		req.Header.Del("Referer")
		return nil
	},
}

func downloadFeishuURL(ctx context.Context, source *url.URL, path string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, source.String(), nil)
	if err != nil {
		return err
	}
	resp, err := feishuImageClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK || resp.ContentLength > maxFeishuImageSize {
		return errors.New("飞书图片下载失败")
	}
	file, err := os.OpenFile(path, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	n, copyErr := io.Copy(file, io.LimitReader(resp.Body, maxFeishuImageSize+1))
	closeErr := file.Close()
	if n > maxFeishuImageSize {
		return errors.New("飞书图片超过 20MB")
	}
	return errors.Join(copyErr, closeErr)
}

func downloadFeishuToken(ctx context.Context, token, dir string) error {
	bin, err := lookupCLI("lark-cli")
	if err != nil {
		return err
	}
	cmd := exec.CommandContext(ctx, bin, "docs", "+media-download", "--as", "user", "--token", token, "--output", "image.download")
	cmd.Dir = dir
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error {
		if err := syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL); err != syscall.ESRCH {
			return err
		}
		return os.ErrProcessDone
	}
	return cmd.Run()
}

func (a *App) importFeishuImage(w http.ResponseWriter, r *http.Request) {
	var input struct {
		URL   string `json:"url"`
		Token string `json:"token"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
		fail(w, 400, "无法读取飞书图片地址")
		return
	}
	source, parseErr := url.Parse(input.URL)
	hasURL := parseErr == nil && feishuImageURL(source)
	hasToken := feishuMediaToken.MatchString(input.Token)
	if (!hasToken && !hasURL) || (input.URL != "" && !hasURL) || (input.Token != "" && !hasToken) {
		fail(w, 400, "飞书图片地址无效")
		return
	}
	dir, err := os.MkdirTemp("", "mws-feishu-image-")
	if err != nil {
		fail(w, 500, "无法创建飞书图片临时目录")
		return
	}
	defer os.RemoveAll(dir)
	path := filepath.Join(dir, "image.download")
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()

	if hasToken {
		tokenCtx, cancelToken := context.WithTimeout(ctx, 15*time.Second)
		err = downloadFeishuToken(tokenCtx, input.Token, dir)
		cancelToken()
	} else {
		err = errors.New("无飞书图片 token")
	}
	if err != nil && hasURL {
		err = downloadFeishuURL(ctx, source, path)
	}
	if err != nil {
		fail(w, 502, "飞书图片下载失败，请检查图片访问权限")
		return
	}
	file, err := os.Open(path)
	if err != nil {
		fail(w, 502, "飞书未返回图片文件")
		return
	}
	data, err := io.ReadAll(io.LimitReader(file, maxFeishuImageSize+1))
	file.Close()
	if err != nil || len(data) > maxFeishuImageSize {
		fail(w, 400, "无法读取飞书图片，最大 20MB")
		return
	}
	asset, err := a.saveImage(data)
	if errors.Is(err, errUnsupportedImage) {
		fail(w, 400, err.Error())
		return
	}
	if err != nil {
		fail(w, 500, "图片保存失败")
		return
	}
	reply(w, 201, map[string]string{"url": asset})
}
