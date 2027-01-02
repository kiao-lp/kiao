package playback

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"unicode/utf8"

	"cel.dev/cel-go/cel"
	"cel.dev/cel-go/common/types"
	"cel.dev/cel-go/common/types/ref"
	"cel.dev/cel-go/parser/gen"
	"github.com/antlr4-go/antlr/v4"

	pkgBoards "kiao/worker/internal/hybridflow-runner/boards"
	runstate "kiao/worker/internal/hybridflow-runner/playback/state"
)

func (r *ChainRunner) playExclusiveGateway(
	ctx context.Context, run *ChainRun, node pkgBoards.FlowNode, values pkgBoards.NodeContext, out PlayOneOutcome,
) PlayOneOutcome {
	out.Round = roundStop
	if node.Type != pkgBoards.FlowNodeTypeExclusiveGateway || node.Archived {
		r.say(run, runstate.NoticeWarning, fmt.Sprintf("“%s” changed while it was being started; the play stops here.", out.Title))
		return out
	}
	next, err := selectRoute(ctx, values, node)
	if r.stopping(run) || ctx.Err() != nil {
		return out
	}
	if err != nil {
		message := fmt.Sprintf("“%s” could not choose a route: %s.", node.Title, err)
		r.LogNote(run, node.ID, "", "", message)
		r.say(run, runstate.NoticeError, message)
		r.fail(run, node.ID)
		return out
	}
	out.nextID = &next
	return r.completeAutomatic(run, node.ID, values.Input, out)
}

func selectRoute(ctx context.Context, values pkgBoards.NodeContext, node pkgBoards.FlowNode) (string, error) {
	if len(node.OnSuccess.FlowNodes) == 1 && len(node.Routes) == 0 {
		return node.OnSuccess.FlowNodes[0], nil
	}
	if len(values.Input) == 0 && values.Workflow == nil && values.Board == nil && len(values.Roles) == 0 {
		return "", fmt.Errorf("the predecessor has no successful JSON output")
	}
	resolve := values.ReferenceResolver()
	variables, err := contextCELVariables(values, resolve)
	if err != nil {
		return "", err
	}
	env, err := routeEnvironment(resolve)
	if err != nil {
		return "", err
	}
	for i, route := range node.Routes {
		if err := ctx.Err(); err != nil {
			return "", err
		}
		matches, err := matchRoute(ctx, env, route.Condition, variables)
		if err != nil {
			return "", fmt.Errorf("route %d: %w", i+1, err)
		}
		if matches {
			if !slices.Contains(node.OnSuccess.FlowNodes, route.FlowNode) || route.FlowNode == "" {
				return "", fmt.Errorf("route %d must name a linked successor", i+1)
			}
			return route.FlowNode, nil
		}
	}
	return "", fmt.Errorf("no route condition matched")
}

func contextCELVariables(values pkgBoards.NodeContext, resolve func(string) (any, error)) (map[string]any, error) {
	variables := map[string]any{"role": values.Roles}
	if len(values.Input) > 0 {
		value, err := resolve("{{input}}")
		if err != nil {
			return nil, err
		}
		variables["input"] = value
	}
	for _, namespace := range []string{"board", "workflow", "context"} {
		variables[namespace] = func() ref.Val {
			value, err := resolve("{{" + namespace + "}}")
			if err != nil {
				return types.NewErr("%s", err)
			}
			return types.DefaultTypeAdapter.NativeToValue(value)
		}
	}
	variables["currentWokflow"], variables["currentWorkflow"] = variables["workflow"], variables["workflow"]
	return variables, nil
}

func routeEnvironment(resolve func(string) (any, error)) (*cel.Env, error) {
	return cel.NewEnv(cel.Variable("input", cel.DynType), cel.Variable("workflow", cel.DynType),
		cel.Variable("board", cel.DynType), cel.Variable("context", cel.DynType),
		cel.Variable("currentWokflow", cel.DynType), cel.Variable("currentWorkflow", cel.DynType),
		cel.Variable("role", cel.MapType(cel.StringType, cel.StringType)),
		cel.Function(routeReferenceFunction, cel.Overload("hybridflow_value_string", []*cel.Type{cel.StringType}, cel.DynType,
			cel.UnaryBinding(func(slot ref.Val) ref.Val {
				value, err := resolve(string(slot.(types.String)))
				if err != nil {
					return types.NewErr("%s", err)
				}
				return types.DefaultTypeAdapter.NativeToValue(value)
			}))))
}

const routeReferenceFunction = "hybridflowValue"

// Only rewrite references in CEL source. The lexer consumes string and byte literals
// and comments as single tokens, so references within them stay literal.
func expandRouteReferences(condition string) string {
	spans := pkgBoards.ContextReferenceSpans(condition)
	if len(spans) == 0 {
		return condition
	}
	source := antlr.NewInputStream(condition)
	lexer := gen.NewCELLexer(source)
	lexer.RemoveErrorListeners() // The compiler reports syntax errors on the resulting source.
	token := lexer.NextToken()
	var result strings.Builder
	var written, previousByte, previousRune int
	for _, span := range spans {
		from, to := span[0], span[1]
		start := previousRune + utf8.RuneCountInString(condition[previousByte:from])
		end := start + utf8.RuneCountInString(condition[from:to])
		previousByte, previousRune = to, end
		for token.GetStop() < start && token.GetTokenType() != antlr.TokenEOF {
			token = lexer.NextToken()
		}
		if token.GetStart() != start || token.GetTokenType() != gen.CELLexerLBRACE {
			continue
		}
		result.WriteString(condition[written:from])
		fmt.Fprintf(&result, "%s(%q)", routeReferenceFunction, condition[from:to])
		written = to
		source.Seek(end)
	}
	result.WriteString(condition[written:])
	return result.String()
}

func matchRoute(ctx context.Context, env *cel.Env, condition string, variables map[string]any) (bool, error) {
	program, err := compileCondition(env, condition)
	if err != nil {
		return false, err
	}
	return evaluateCondition(ctx, program, variables)
}

func compileCondition(env *cel.Env, condition string) (cel.Program, error) {
	ast, issues := env.Compile(expandRouteReferences(condition))
	if err := issues.Err(); err != nil {
		return nil, err
	}
	return env.Program(ast, cel.CostLimit(1_000_000), cel.InterruptCheckFrequency(100))
}

func evaluateCondition(ctx context.Context, program cel.Program, variables map[string]any) (bool, error) {
	result, _, err := program.ContextEval(ctx, variables)
	if err != nil {
		return false, err
	}
	matched, ok := result.(types.Bool)
	if !ok {
		return false, fmt.Errorf("the condition must return a boolean")
	}
	return bool(matched), nil
}
