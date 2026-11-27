// Copyright 2026, Wavelet contributors
// SPDX-License-Identifier: Apache-2.0

package procinfo

// SysProc is one process as the system-wide process snapshot reports it.
// Times are in milliseconds: CreateTime since the Unix epoch, CpuTimeMs as user plus kernel time since the process
// started.
type SysProc struct {
	Pid          int32
	Ppid         int32
	Name         string
	CreateTime   int64
	CpuTimeMs    float64
	PrivateBytes int64
	WorkingSet   int64
	NumThreads   int32
	NumHandles   int32
}
