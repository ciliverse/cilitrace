package locale

import (
	"strings"
	"testing"
)

func TestEnglishDiagnostics(t *testing.T) {
	for msg, part := range map[string]string{
		"只支持 IPv4：::1":                                "Only IPv4",
		"第一期只追踪 IPv4：::1":                             "Only IPv4",
		"解析 example.test：没有 IPv4 地址":                  "Could not resolve example.test. No IPv4",
		"解析 host.test：lookup host.test: no such host": "lookup host.test: no such host",
		"udp 探测都不可用：启动 traceroute：file not found":     "No UDP probe is available. Could not start traceroute. file not found",
		"不支持的协议 foo，可选 icmp、udp、tcp":                  "Choose ICMP, UDP or TCP",
		"端口 80000 不在 1 到 65535 之间":                    "between 1 and 65535",
		"history unavailable":                         "history unavailable",
	} {
		if got := English(msg); !strings.Contains(got, part) {
			t.Errorf("%s got %q, want %q", msg, got, part)
		}
	}
	if got := English(""); got != "" {
		t.Errorf("unexpected error %q", got)
	}
}
