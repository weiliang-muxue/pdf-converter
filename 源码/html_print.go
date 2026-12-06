package main

import _ "embed"

//go:embed html_print.js
var htmlPrintScript string

func htmlViewportWidth(options htmlOptions) int {
	if options.Width != 0 {
		return options.Width
	}
	if options.Paper == "long" {
		return 1280
	}
	if options.Landscape {
		return 1123
	}
	return 794
}
