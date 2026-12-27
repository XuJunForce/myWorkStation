package main

import "net/http"

// Stored transactionally alongside the workspace, never delivered to sync,
// snapshots, search, exports or other agents.
type collaborationPrivate struct {
	BotSecrets map[string]botSecret       `json:"botSecrets,omitempty"`
	BotMemory  map[string]string          `json:"botMemory,omitempty"`
	Jobs       []backgroundJob            `json:"jobs,omitempty"`
	Fleet      computerFleet              `json:"fleet,omitempty"`
	Peers      map[string]linkedWorkspace `json:"peers,omitempty"`
	Access     memberAccess               `json:"access,omitempty"`
	Apps       integrationStore           `json:"apps,omitempty"`
	Reviews    map[string]*reviewArchive  `json:"reviews,omitempty"`
	Push       workspacePush              `json:"push,omitempty"`
}
type NotificationPreferences struct {
	Level       string `json:"level,omitempty"`
	Paused      bool   `json:"paused,omitempty"`
	Quiet       bool   `json:"quiet,omitempty"`
	From        string `json:"from,omitempty"`
	To          string `json:"to,omitempty"`
	Timezone    string `json:"timezone,omitempty"`
	HidePreview bool   `json:"hidePreview,omitempty"`
	Sound       bool   `json:"sound,omitempty"`
}
type WorkspacePreferences struct {
	Greeter       string                  `json:"greeter,omitempty"`
	Introduce     bool                    `json:"introduce,omitempty"`
	AllowContext  bool                    `json:"allowContext,omitempty"`
	Name          string                  `json:"name,omitempty"`
	Avatar        string                  `json:"avatar,omitempty"`
	Notifications NotificationPreferences `json:"notifications,omitempty"`
	HideAll       bool                    `json:"hideAll,omitempty"`
	Welcome       string                  `json:"welcome,omitempty"`
	Agreement     string                  `json:"agreement,omitempty"`
}

func (a *App) registerCollaboration(m *http.ServeMux) {

	for _, base := range []string{"/api/agents/", "/api/v1/agents/"} {
		m.HandleFunc("POST "+base+"activity", a.activityAction)
		m.HandleFunc("GET "+base+"review-preview", previewContainer)
		m.HandleFunc("GET "+base+"settings", a.workspaceSettings)
		m.HandleFunc("GET "+base+"peers", a.peers)
		m.HandleFunc("GET "+base+"processes", a.agentProcesses)
		m.HandleFunc("POST "+base+"processes", a.agentProcesses)
		m.HandleFunc("GET "+base+"computers", a.manageComputers)
		m.HandleFunc("POST "+base+"computers", a.manageComputers)
		m.HandleFunc("POST "+base+"peers", a.peers)
		m.HandleFunc("GET "+base+"peers/{peer}/rooms", a.peerRequest)
		m.HandleFunc("GET "+base+"peers/{peer}/reviews/{review}", a.peerRequest)
		m.HandleFunc("POST "+base+"peers/{peer}/reviews/{review}", a.peerRequest)
		m.HandleFunc("GET "+base+"peers/{peer}/file/{id}/{file}", a.peerRequest)
		m.HandleFunc("POST "+base+"peers/{peer}/message", a.peerRequest)
		m.HandleFunc("POST "+base+"peers/{peer}/change", a.peerRequest)
		m.HandleFunc("POST "+base+"peers/{peer}/ask", a.peerAsk)
		m.HandleFunc("PUT "+base+"settings", a.workspaceSettings)
		m.HandleFunc("POST "+base+"access", a.ownerAccess)
		m.HandleFunc("POST "+base+"invitations/{id}/mail", a.sendInvitation)
		m.HandleFunc("GET "+base+"public-export", a.exportWorkspace)
		m.HandleFunc("GET "+base+"applications", a.applications)
		m.HandleFunc("POST "+base+"applications", a.applications)
		m.HandleFunc("GET "+base+"artifacts/{id}/history", a.artifactHistory)
		m.HandleFunc("POST "+base+"artifacts/{id}/actions", a.artifactAction)
		m.HandleFunc("GET "+base+"notifications", a.notifications)
		m.HandleFunc("PUT "+base+"notifications", a.notificationSettings)
		m.HandleFunc("POST "+base+"notifications/push", a.notificationPush)
		m.HandleFunc("POST "+base+"notifications/devices", a.notificationDevices)
		m.HandleFunc("GET "+base+"members/{id}/usage", a.agentUsage)
		m.HandleFunc("GET "+base+"messages/{id}/delivery", a.messageDelivery)
		m.HandleFunc("GET "+base+"messages/{id}/attachments/{file}/preview", a.agentsAttachment)
	}
}
