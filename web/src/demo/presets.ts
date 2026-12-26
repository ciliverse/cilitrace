// Public examples only. The demo never loads a saved trace from disk.
export const presets = [
  { key: "atlantic", target: "seattle.example.net", protocol: "icmp" },
  { key: "pacific", target: "vancouver.example.net", protocol: "tcp" },
  { key: "udpGap", target: "tokyo.example.net", protocol: "udp" },
] as const;
