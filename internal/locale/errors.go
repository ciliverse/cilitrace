// Package locale provides English versions of diagnostics shared by the UI, CLI and old SQLite records.
package locale

import (
	"strings"
	"unicode"
)

var messages = map[string]string{
	"请填写网址或 IP":             "Enter a domain or IPv4 address.",
	"目标为空":                  "Enter a target.",
	"跳数、次数和端口不能为负数":         "Hop count, probes per hop and port cannot be negative.",
	"最大跳数不能超过 64":           "The hop limit is 64.",
	"每跳探测次数不能超过 10":         "You can send up to 10 probes per hop.",
	"这次追踪已经结束或不存在":          "This trace has finished or no longer exists.",
	"找不到这次追踪":               "Trace not found.",
	"还没收到任何一跳就停止了":          "The trace stopped before any hop was recorded.",
	"历史保存失败，请及时导出这次追踪。":     "Could not save this trace to history. Export it before leaving.",
	"没有 IPv4 地址":            "No IPv4 address was found.",
	"错误队列探测只在 Linux 上可用":    "Socket error queues are only supported on Linux.",
	"只接受 IPv4":              "Only IPv4 is supported.",
	"traceroute 回退只接受 IPv4": "The traceroute fallback only supports IPv4.",
	"icmp 只接受 IPv4":         "ICMP only supports IPv4.",
	"没有 IPv4 套接字":           "No IPv4 socket is available.",
	"没有回应":                  "No reply.",
	"没有可用的 MMDB":            "No IP database is available.",
}

// English preserves system diagnostics and the original host or address. Stored records
// only contain the original message, so the same conversion is used for live and replayed errors.
func English(msg string) string {
	if text, ok := messages[msg]; ok {
		return text
	}
	switch {
	case msg == "":
		return ""
	case strings.HasPrefix(msg, "不支持的协议 "):
		return "Unsupported protocol. Choose ICMP, UDP or TCP."
	case strings.HasPrefix(msg, "端口 "):
		return "The port must be between 1 and 65535."
	case strings.HasPrefix(msg, "第一期只追踪 IPv4："), strings.HasPrefix(msg, "只支持 IPv4："):
		return "Only IPv4 is supported."
	case strings.HasPrefix(msg, "解析 "):
		target, why, ok := strings.Cut(strings.TrimPrefix(msg, "解析 "), "：")
		if ok {
			return "Could not resolve " + target + ". " + English(why)
		}
	case strings.HasPrefix(msg, "启动 traceroute："):
		return "Could not start traceroute. " + strings.TrimPrefix(msg, "启动 traceroute：")
	case strings.HasPrefix(msg, "打开城市库 ") || strings.HasPrefix(msg, "打开 ASN 库 "):
		_, why, _ := strings.Cut(msg, "：")
		return "Could not open the IP database. " + why
	}
	if protocol, why, ok := strings.Cut(msg, " 探测都不可用："); ok {
		return "No " + strings.ToUpper(protocol) + " probe is available. " + English(why)
	}
	if strings.ContainsFunc(msg, func(r rune) bool { return unicode.Is(unicode.Han, r) }) {
		return "The trace could not be completed. Check the target and local probe settings."
	}
	return msg
}
