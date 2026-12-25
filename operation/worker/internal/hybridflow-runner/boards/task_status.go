package boards

import (
	"fmt"
	"strings"
)

const taskStatusLabel = "task-status"

const TaskStatusInstructions = "When ending a turn with a form, omit task-status and all exports. Otherwise, choose the status of the Hybridflow task you are executing by including one fenced block labelled " + taskStatusLabel +
	" in your final reply. Put only done, blocked or error inside the block. A blocked task uses this block.\n\n```" + taskStatusLabel + "\nblocked\n```\n\n" +
	"Use done when the task succeeds, blocked when a dependency prevents completion, and error when the work fails. " +
	"Explain any dependency or failure in your prose. The runner validates configured output and advances the chain only for done. " +
	"If you omit the block, the runner assumes done. The runner applies the status automatically."

func TaskCompletionStatus(message string) (string, error) {
	lines := strings.Split(strings.ReplaceAll(message, "\r\n", "\n"), "\n")
	status := ""
	for _, block := range codeFences(lines) {
		if block.label != taskStatusLabel {
			continue
		}
		if status != "" || block.end < 0 {
			return "", fmt.Errorf("the final reply must contain at most one complete %s block", taskStatusLabel)
		}
		status = strings.ToLower(strings.TrimSpace(strings.Join(lines[block.start+1:block.end], "\n")))
		switch status {
		case FlowNodeStatusDone, FlowNodeStatusBlocked, FlowNodeStatusError:
		default:
			return "", fmt.Errorf("the %s block must contain only done, blocked or error", taskStatusLabel)
		}
	}
	if status == "" {
		return FlowNodeStatusDone, nil
	}
	return status, nil
}
