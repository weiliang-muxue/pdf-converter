package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

// Every asset is streamed into an opaque file. Archive paths only become keys
// in the virtual browser origin, never filesystem destinations.
func loadHTMLArchive(ctx context.Context, input, dir, format string, remaining int64) (map[string]htmlAsset, []string, error) {
	if format == "zip" {
		return loadHTMLZip(ctx, input, dir, remaining)
	}
	if format == "rar" {
		f, err := os.Open(input)
		if err != nil {
			return nil, nil, err
		}
		signature := make([]byte, 8)
		_, _ = io.ReadFull(f, signature)
		f.Close()
		if bytes.Equal(signature, []byte{'R', 'a', 'r', '!', 0x1a, 7, 1, 0}) {
			format = "rar5"
		}
	}
	var listing bytes.Buffer
	common := []string{"-t" + format, "-sccUTF-8", "-p-", "-y", "-mmt=1"}
	args := append([]string{"l", "-slt", "-ba"}, common...)
	args = append(args, "--", input)
	if _, err := runArchive(ctx, dir, &listing, 2<<20, args...); err != nil {
		return nil, nil, errors.New("无法读取压缩包，请确认未损坏、未加密且不是分卷")
	}
	items, err := parseArchiveListMode(listing.Bytes(), true)
	if err != nil {
		return nil, nil, err
	}
	var size int64
	var names []string
	for _, item := range items {
		size += item.size
		name := strings.ReplaceAll(item.name, "\\", "/")
		if !validHTMLPath(name) {
			return nil, nil, errors.New("压缩包含有不支持的路径")
		}
		if isHTML(name) {
			if item.size == 0 {
				return nil, nil, errors.New("HTML 文件不能为空")
			}
			names = append(names, name)
		}
	}
	if size > remaining {
		return nil, nil, errors.New("所有资源解压后总计不能超过 200 MB")
	}
	if len(names) == 0 || len(names) > htmlMaxFiles {
		return nil, nil, errors.New("压缩包须包含 1–50 个 HTML")
	}
	assets := map[string]htmlAsset{}
	for i, item := range items {
		target := filepath.Join(dir, fmt.Sprintf("asset-%d", i))
		out, err := os.Create(target)
		if err != nil {
			return nil, nil, err
		}
		args = append([]string{"x", "-so", "-spd", "-ssc", "-bb0", "-bd"}, common...)
		args = append(args, "--", input, item.name)
		n, err := runArchive(ctx, dir, out, item.size, args...)
		closeErr := out.Close()
		if err != nil || closeErr != nil || n != item.size {
			return nil, nil, errors.New("解压失败：文件损坏、数据校验失败或超过资源限制")
		}
		assets[strings.ReplaceAll(item.name, "\\", "/")] = htmlAsset{target, n}
	}
	return assets, names, nil
}
