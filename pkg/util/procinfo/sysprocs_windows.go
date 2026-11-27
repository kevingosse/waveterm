// Copyright 2026, Wavelet contributors
// SPDX-License-Identifier: Apache-2.0

package procinfo

import (
	"errors"
	"fmt"
	"sync"
	"unsafe"

	"golang.org/x/sys/windows"
)

// FILETIME counts 100 ns intervals since 1601; this is the Unix epoch on that scale.
const fileTimeUnixEpoch = 116444736000000000

const fileTimeTicksPerMs = 10000

var sysProcBufLock sync.Mutex

// The snapshot is a few hundred KB and is taken every second while a process is monitored, so its buffer is kept.
// []uint64 rather than []byte because the records in it must be 8-byte aligned.
var sysProcBuf []uint64

// ReadSystemProcesses returns every process on the machine, from a single NtQuerySystemInformation call. Unlike
// OpenProcess it needs no access to the processes themselves, so it also sees elevated and protected ones.
func ReadSystemProcesses() (map[int32]*SysProc, error) {
	sysProcBufLock.Lock()
	defer sysProcBufLock.Unlock()
	if sysProcBuf == nil {
		sysProcBuf = make([]uint64, 128*1024)
	}
	var retLen uint32
	var err error
	for range 5 {
		err = windows.NtQuerySystemInformation(
			windows.SystemProcessInformation,
			unsafe.Pointer(&sysProcBuf[0]),
			uint32(len(sysProcBuf)*8),
			&retLen,
		)
		if !errors.Is(err, windows.STATUS_INFO_LENGTH_MISMATCH) {
			break
		}
		// processes can start between the two calls, so leave some room
		sysProcBuf = make([]uint64, (int(retLen)+64*1024)/8)
	}
	if err != nil {
		return nil, fmt.Errorf("procinfo: NtQuerySystemInformation: %w", err)
	}
	procs := make(map[int32]*SysProc, 512)
	base := unsafe.Pointer(&sysProcBuf[0])
	offset := uintptr(0)
	for {
		spi := (*windows.SYSTEM_PROCESS_INFORMATION)(unsafe.Add(base, offset))
		pid := int32(spi.UniqueProcessID)
		name := ntUnicodeToString(spi.ImageName)
		if pid == 0 && name == "" {
			name = "System Idle Process"
		}
		procs[pid] = &SysProc{
			Pid:          pid,
			Ppid:         int32(spi.InheritedFromUniqueProcessID),
			Name:         name,
			CreateTime:   fileTimeToUnixMs(spi.CreateTime),
			CpuTimeMs:    float64(spi.UserTime+spi.KernelTime) / fileTimeTicksPerMs,
			PrivateBytes: int64(spi.PrivatePageCount),
			WorkingSet:   int64(spi.WorkingSetSize),
			NumThreads:   int32(spi.NumberOfThreads),
			NumHandles:   int32(spi.HandleCount),
		}
		if spi.NextEntryOffset == 0 {
			break
		}
		offset += uintptr(spi.NextEntryOffset)
	}
	return procs, nil
}

// GetCommandLine returns the command line a process was started with.
func GetCommandLine(pid int32) (string, error) {
	handle, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, uint32(pid))
	if err != nil {
		return "", err
	}
	defer windows.CloseHandle(handle)
	buf := make([]uint64, 512)
	var retLen uint32
	for range 3 {
		err = windows.NtQueryInformationProcess(
			handle,
			windows.ProcessCommandLineInformation,
			unsafe.Pointer(&buf[0]),
			uint32(len(buf)*8),
			&retLen,
		)
		if !errors.Is(err, windows.STATUS_INFO_LENGTH_MISMATCH) &&
			!errors.Is(err, windows.STATUS_BUFFER_TOO_SMALL) &&
			!errors.Is(err, windows.STATUS_BUFFER_OVERFLOW) {
			break
		}
		buf = make([]uint64, int(retLen)/8+1)
	}
	if err != nil {
		return "", err
	}
	return ntUnicodeToString(*(*windows.NTUnicodeString)(unsafe.Pointer(&buf[0]))), nil
}

func ntUnicodeToString(s windows.NTUnicodeString) string {
	if s.Buffer == nil || s.Length == 0 {
		return ""
	}
	return windows.UTF16ToString(unsafe.Slice(s.Buffer, s.Length/2))
}

func fileTimeToUnixMs(ft int64) int64 {
	if ft <= fileTimeUnixEpoch {
		return 0
	}
	return (ft - fileTimeUnixEpoch) / fileTimeTicksPerMs
}
