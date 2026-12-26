package probe

import "testing"

func TestEmbeddedEcho(t *testing.T) {
	// 20-byte IPv4 header, then ICMP echo id=0x1234 seq=7
	data := make([]byte, 28)
	data[0] = 0x45
	data[24] = 0x12
	data[25] = 0x34
	data[26] = 0x00
	data[27] = 0x07
	id, seq, ok := embeddedEcho(data)
	if !ok || id != 0x1234 || seq != 7 {
		t.Fatalf("id=%d seq=%d ok=%v", id, seq, ok)
	}
}
