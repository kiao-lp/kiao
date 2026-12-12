package services

import (
	"math"
	"regexp"
	"strings"

	"kiao/hybridflow-store/core/entities"
)

const defaultScriptTimeoutSeconds = 300

var environmentName = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)

var containerProfileID = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$`)

func validateSystemScript(script, workingFolder *string, timeoutSeconds *int, environment map[string]string, profile *string) error {
	if err := validateProfile(profile); err != nil {
		return err
	}
	if script != nil && strings.ContainsRune(*script, 0) {
		return entities.Invalidf("a system script cannot contain a NUL byte")
	}
	if workingFolder != nil && strings.ContainsRune(*workingFolder, 0) {
		return entities.Invalidf("a system script working folder cannot contain a NUL byte")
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

func validateProfile(profile *string) error {
	if profile != nil && *profile != "" && !containerProfileID.MatchString(*profile) {
		return entities.Invalidf("invalid container profile ID")
	}
	return nil
}
