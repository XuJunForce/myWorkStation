// Package pushbridge defines the short-lived mailbox shared by the local
// workstation and its notification companion. No workspace APIs live here.
package pushbridge

import "time"

const (
	Path       = "/mws-push/"
	PairTTL    = 10 * time.Minute
	ReceiptTTL = 3 * time.Minute
)

// Envelope contains only a one-use wrapped AES key, nonce and ciphertext.
// The phone encrypts to an ephemeral RSA public key held for one pairing.
type Envelope struct {
	Key  []byte `json:"key"`
	IV   []byte `json:"iv"`
	Data []byte `json:"data"`
}
type Request struct {
	Code  string    `json:"code"`
	VAPID string    `json:"vapid,omitempty"`
	SPKI  []byte    `json:"spki,omitempty"`
	Box   *Envelope `json:"box,omitempty"`
}
type Reply struct {
	State string    `json:"state"`
	VAPID string    `json:"vapid,omitempty"`
	SPKI  []byte    `json:"spki,omitempty"`
	Box   *Envelope `json:"box,omitempty"`
}
