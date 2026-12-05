package services

import (
	"math"
	"regexp"
	"strings"

	"kiao/hybridflow-store/core/entities"
)

const defaultScriptTimeoutSeconds = 300

var environmentName = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)

func validateSystemScript(script *string, timeoutSeconds *int, environment map[string]string) error {
	if script != nil && strings.ContainsRune(*script, 0) {
		return entities.Invalidf("a system script cannot contain a NUL byte")
	}
	if timeoutSeconds != nil && (*timeoutSeconds < 1 || *timeoutSeconds > math.MaxInt32) {
		return entities.Invalidf("a system script timeout must be between 1 and %d seconds", math.MaxInt32)
	}
	for name, value := range environment {
		if !environmentName.MatchString(name) {
			return entities.Invalidf("a system script environment variable name must start with a letter or underscore and contain only letters, digits and underscores")
		}
		if strings.ContainsRune(value, 0) {
			return entities.Invalidf("a system script environment variable cannot contain a NUL byte")
		}
	}
	return nil
}
