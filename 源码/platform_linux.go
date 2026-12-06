package main

import (
	"fmt"
	"os"
	"os/exec"

	"syscall"
)

func configureCommand(cmd *exec.Cmd) { cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true} }
func killCommand(cmd *exec.Cmd) {
	_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
	_ = cmd.Process.Kill()
}
func openBrowser(address string) error { return exec.Command("xdg-open", address).Run() }
func showError(message string)         { fmt.Fprintln(os.Stderr, message) }
