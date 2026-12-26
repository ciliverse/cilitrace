//go:build !linux

package probe

import (
	"context"
	"errors"
	"net"
)

type Socket struct {
	Protocol string
}

func NewSocket(protocol string) Socket { return Socket{Protocol: protocol} }

func (s Socket) Name() string { return s.Protocol + "·socket" }

func (Socket) Available() error { return errors.New("错误队列探测只在 Linux 上可用") }

func (s Socket) Trace(context.Context, net.IP, Options) (<-chan Hop, error) {
	return nil, s.Available()
}
