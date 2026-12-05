package entities

import "regexp"

// The runner resolves these references when it plays the flow node.
var nodeContextReference = regexp.MustCompile(`\{\{\s*(?:(?:input|board|workflow|context)(?:\.[^{}\s]+)?|boardFolder|workflowFolder|role\.` + roleIDPattern + `)\s*\}\}`)

func HasNodeContextReference(text string) bool { return nodeContextReference.MatchString(text) }
