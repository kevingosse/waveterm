// Copyright 2026, Wavelet contributors
// SPDX-License-Identifier: Apache-2.0

//go:build !windows

package winrecover

// RecoverDisabledWindow does nothing here: only Windows lets a program disable another program's window.
func RecoverDisabledWindow(hwndNum int64) (bool, error) {
	return false, nil
}
