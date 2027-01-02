package playback

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"strconv"
	"strings"

	"cel.dev/cel-go/cel"
	"github.com/santhosh-tekuri/jsonschema/v6"
	"kiao/worker/internal/hybridflow-runner/boards"
)

func (p *preparedCardTest) prepareAssertions() error {
	expect := p.attempt.Definition.Expect
	var err error
	if expect.Schema != nil {
		p.schema, err = boards.CompileOutput(expect.Schema)
		if err != nil {
			return fmt.Errorf("test expectation: %w", err)
		}
	}
	if expect.Output != nil {
		constraint, err := json.Marshal(map[string]json.RawMessage{"const": expect.Output})
		if err != nil {
			return err
		}
		p.exact, err = boards.CompileOutput(constraint)
		if err != nil {
			return err
		}
	}
	if len(expect.CEL) == 0 {
		return nil
	}
	resolve := p.values.ReferenceResolver()
	p.variables, err = contextCELVariables(p.values, resolve)
	if err != nil {
		return err
	}
	env, err := routeEnvironment(resolve)
	if err != nil {
		return err
	}
	env, err = env.Extend(cel.Variable("output", cel.DynType), cel.Variable("exitCode", cel.DynType), cel.Variable("status", cel.StringType))
	if err != nil {
		return err
	}
	for i, condition := range expect.CEL {
		program, err := compileCondition(env, condition)
		if err != nil {
			return fmt.Errorf("CEL condition %d: %w", i+1, err)
		}
		p.conditions = append(p.conditions, program)
	}
	return nil
}

func (p *preparedCardTest) readOutput(message string, truncated bool) {
	a := &p.attempt
	expect := a.Definition.Expect
	contractApplies := p.contract != nil && (!p.node.IsAI() || a.Status == boards.FlowNodeStatusDone)
	if truncated && (contractApplies || expect.Schema != nil || expect.Output != nil || len(expect.CEL) > 0) {
		a.Differences = append(a.Differences, "The output was truncated before it could be checked.")
		return
	}
	output, err := boards.ReadOutputBlock(message)
	if err != nil {
		a.Differences = append(a.Differences, err.Error())
		return
	}
	if output == nil && !contractApplies && json.Valid([]byte(message)) {
		output = json.RawMessage(strings.TrimSpace(message))
	}
	if output == nil && a.ExitCode != nil && !p.node.IsAI() {
		output = json.RawMessage(fmt.Sprintf(`{"exitCode":%d}`, *a.ExitCode))
	}
	a.Output = output
	if contractApplies {
		p.checkSchema(p.contract, "Card output schema")
	}
}

func (p *preparedCardTest) checkSchema(contract *boards.OutputContract, label string) {
	a := &p.attempt
	if a.Output == nil {
		a.Differences = append(a.Differences, label+" requires a JSON output.")
	} else if err := contract.Validate(a.Output); err != nil {
		a.Differences = append(a.Differences, label+": "+err.Error())
	}
}

func (p *preparedCardTest) evaluate(ctx context.Context) {
	a, expect := &p.attempt, p.attempt.Definition.Expect
	checked := p.contract != nil && (!p.node.IsAI() || a.Status == boards.FlowNodeStatusDone)
	if expect.ExitCode != nil {
		checked = true
		got := "none"
		if a.ExitCode != nil {
			got = strconv.Itoa(*a.ExitCode)
		}
		if a.ExitCode == nil || *a.ExitCode != *expect.ExitCode {
			a.Differences = append(a.Differences, fmt.Sprintf("Expected exit code %d, got %s.", *expect.ExitCode, got))
		}
	}
	if expect.Status != "" {
		checked = true
		if a.Status != expect.Status {
			a.Differences = append(a.Differences, fmt.Sprintf("Expected AI status %q, got %q.", expect.Status, a.Status))
		}
	}
	if p.schema != nil {
		checked = true
		p.checkSchema(p.schema, "Test output schema")
	}
	if p.exact != nil {
		checked = true
		if a.Output == nil || p.exact.Validate(a.Output) != nil {
			a.Differences = append(a.Differences, "The JSON output differs from the expected value.")
		}
	}
	if len(p.conditions) > 0 {
		checked = true
		p.evaluateConditions(ctx)
	}
	switch {
	case len(a.Differences) > 0:
		a.State = "failed"
	case checked:
		a.State = "passed"
	default:
		a.State = "review"
	}
}

func (p *preparedCardTest) evaluateConditions(ctx context.Context) {
	a := &p.attempt
	var output any
	if a.Output != nil {
		output, _ = jsonschema.UnmarshalJSON(bytes.NewReader(a.Output))
	}
	vars := maps.Clone(p.variables)
	vars["output"], vars["status"], vars["exitCode"] = output, a.Status, nil
	if a.ExitCode != nil {
		vars["exitCode"] = *a.ExitCode
	}
	for i, condition := range p.conditions {
		ok, err := evaluateCondition(ctx, condition, vars)
		if err != nil {
			a.Differences = append(a.Differences, fmt.Sprintf("CEL condition %d: %v", i+1, err))
		} else if !ok {
			a.Differences = append(a.Differences, fmt.Sprintf("CEL condition %d is false.", i+1))
		}
	}
}
