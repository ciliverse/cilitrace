package model

// Schema 是事件 JSON 的版本。加字段时递增，前端按版本读。
const Schema = 3

// Database 仅公开可核实的库类型和构建日期，不包含本地路径。
type Database struct {
	Provider string `json:"provider"`
	Built    string `json:"built,omitempty"`
}

// DataSources 的空对象表示未加载地址库。历史记录缺失该字段时来源未知。
type DataSources struct {
	City *Database `json:"city,omitempty"`
	ASN  *Database `json:"asn,omitempty"`
}

type Place struct {
	Country   string  `json:"country,omitempty"`
	City      string  `json:"city,omitempty"`
	CountryEN string  `json:"countryEn,omitempty"`
	CityEN    string  `json:"cityEn,omitempty"`
	ASN       string  `json:"asn,omitempty"`
	Org       string  `json:"org,omitempty"`
	Lat       float64 `json:"lat"`
	Lon       float64 `json:"lon"`
	Local     bool    `json:"local,omitempty"`
	Located   bool    `json:"located"`
}

type Hop struct {
	TTL int    `json:"ttl"`
	IP  string `json:"ip,omitempty"`
	// 同一 TTL 有多台路由器回应时，RTT 是这组地址的统计值。
	Responders []string  `json:"responders,omitempty"`
	Hostname   string    `json:"hostname,omitempty"`
	RTTs       []float64 `json:"rtts"`
	Sent       int       `json:"sent"`
	Recv       int       `json:"recv"`
	Timeout    bool      `json:"timeout"`
	// 旧记录缺少这个字段，客户端仅对旧记录回退到比较地址。
	TargetReply *bool  `json:"targetReply,omitempty"`
	Private     bool   `json:"private"`
	Place       *Place `json:"place,omitempty"`
	// Note 是不可达标记，例如 !H 主机不可达、!X 被管理策略拦下。
	Note string `json:"note,omitempty"`
}

// Locations 按 TTL 给出有地址的公网跳的定位判定。原始库记录始终留在 Hop.Place。
// 新的回应可能改变先前跳的判定，因此实时事件携带的是当前整条路径的判定。
type Locations map[int]Location

type Location struct {
	Status string `json:"status"`
	Hint   string `json:"hint,omitempty"`
	// 只在相邻可用点的直线距离本身已超出往返延迟估算范围时给出。
	FromTTL    int `json:"fromTtl,omitempty"`
	DistanceKM int `json:"distanceKm,omitempty"`
	BudgetKM   int `json:"budgetKm,omitempty"`
}

type Jump struct {
	FromTTL int     `json:"fromTtl"`
	ToTTL   int     `json:"toTtl"`
	DeltaMs float64 `json:"deltaMs"`
}

type Summary struct {
	Target      string       `json:"target"`
	ResolvedIP  string       `json:"resolvedIp"`
	Countries   []string     `json:"countries"`
	CountriesEN []string     `json:"countriesEn,omitempty"`
	Sources     *DataSources `json:"sources,omitempty"`
	Networks    []string     `json:"networks"`
	Locations   Locations    `json:"locations"`
	BiggestJump *Jump        `json:"biggestJump,omitempty"`
	Probe       string       `json:"probe"`
	Protocol    string       `json:"protocol,omitempty"`
	Port        int          `json:"port,omitempty"`
	MaxHops     int          `json:"maxHops,omitempty"`
	Queries     int          `json:"queries,omitempty"`
	// Stopped 表示追踪被手动停止或超时，跳表只是一部分。
	Stopped bool `json:"stopped,omitempty"`
	// Continuous 表示这次是持续探测（mtr）。
	Continuous bool `json:"continuous,omitempty"`
	// Rounds 是持续探测完成的轮数；单次追踪为 1。
	Rounds int `json:"rounds,omitempty"`
}

type Event struct {
	Schema     int       `json:"schema"`
	Type       string    `json:"type"`
	TraceID    string    `json:"traceId"`
	Hop        *Hop      `json:"hop,omitempty"`
	Locations  Locations `json:"locations,omitempty"`
	ResolvedIP string    `json:"resolvedIp,omitempty"`
	Summary    *Summary  `json:"summary,omitempty"`
	Error      string    `json:"error,omitempty"`
	ErrorEN    string    `json:"errorEn,omitempty"`
	SaveError  string    `json:"saveError,omitempty"`
}

func NewEvent(kind, traceID string) Event {
	return Event{Schema: Schema, Type: kind, TraceID: traceID}
}
