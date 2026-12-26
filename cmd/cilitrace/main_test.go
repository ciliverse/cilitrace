package main

import (
	"github.com/ciliverse/cilitrace/internal/model"
	"testing"
)

func TestCLILanguage(t *testing.T) {
	place := &model.Place{Country: "中国", City: "北京", CountryEN: "China", CityEN: "Beijing", ASN: "AS64500"}
	t.Setenv("LC_ALL", "zh_CN.UTF-8")
	t.Setenv("CILITRACE_LANG", "en")
	if got := joinPlace(place); got != "Beijing, China AS64500" {
		t.Error(got)
	}
	if message("请输入目标") == "请输入目标" {
		t.Error("untranslated error")
	}
	t.Setenv("CILITRACE_LANG", "")
	if got := joinPlace(place); got != "北京, 中国 AS64500" {
		t.Error(got)
	}
	t.Setenv("LC_ALL", "en_GB.UTF-8")
	if !useEnglish() {
		t.Error("wrong CLI locale")
	}
	t.Setenv("CILITRACE_LANG", "zh")
	if useEnglish() {
		t.Error("explicit preference overridden")
	}
}
