//go:build !darwin && !linux

package main

func computerDiskUsedPercent(path string) *float64 { return nil }
func computerMemoryUsedPercent() *float64         { return nil }

