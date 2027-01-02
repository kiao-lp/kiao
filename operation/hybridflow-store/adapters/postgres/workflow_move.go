package postgres

import (
	"context"
	"slices"

	"github.com/jackc/pgx/v5"

	"kiao/hybridflow-store/core/entities"
)

func (s *BoardStore) MoveWorkflow(ctx context.Context, id, sourceID, destinationID, actor string, place func([]entities.FlowNode, []entities.FlowNode) error) error {
	return inTx(ctx, s.pool, actor, func(tx pgx.Tx) error {
		// Use the same locks as successor edits. Moves into a common destination also share the placement lock.
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended(id::text, 31))
			FROM (SELECT id FROM board WHERE id::text IN ($1, $2) ORDER BY id) AS boards`, sourceID, destinationID); err != nil {
			return translate(err, "the workflow's boards")
		}
		var archived bool
		if err := tx.QueryRow(ctx, `SELECT archived_at IS NOT NULL FROM board WHERE id::text = $1 FOR SHARE`, destinationID).Scan(&archived); err != nil {
			return translate(err, "the destination board")
		}
		if archived {
			return entities.Invalidf("choose a board that is not archived")
		}
		var currentBoard string
		if err := tx.QueryRow(ctx, `SELECT board_id::text FROM workflow WHERE id::text = $1 FOR UPDATE`, id).Scan(&currentBoard); err != nil {
			return translate(err, "the workflow")
		}
		if currentBoard == destinationID {
			return nil
		}
		if currentBoard != sourceID {
			return entities.NotFoundf("the workflow on the source board")
		}

		// Lock the members before checking for a run claim or reading their saved positions.
		if _, err := tx.Exec(ctx, `SELECT id FROM flow_node WHERE workflow_id = $1::uuid ORDER BY id FOR NO KEY UPDATE`, id); err != nil {
			return translate(err, "the workflow's members")
		}
		// Keep historical records on their original board. Detach them before
		// calculating which links would cross the workflow boundary.
		if _, err := tx.Exec(ctx, `UPDATE flow_node SET workflow_id = NULL WHERE workflow_id = $1::uuid AND archived`, id); err != nil {
			return translate(err, "archived workflow members")
		}
		members, err := listFlowNodes(ctx, tx, sourceID)
		if err != nil {
			return err
		}
		members = slices.DeleteFunc(members, func(node entities.FlowNode) bool { return node.WorkflowID != id })
		destination, err := listFlowNodes(ctx, tx, destinationID)
		if err != nil {
			return err
		}
		if err := place(members, destination); err != nil {
			return err
		}
		if err := unlinkWorkflowBoundary(ctx, tx, id, sourceID); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE workflow SET board_id = $2::uuid WHERE id = $1::uuid`, id, destinationID); err != nil {
			return translate(err, "the workflow")
		}

		ids, xs, ys := make([]string, len(members)), make([]int, len(members)), make([]int, len(members))
		for i, node := range members {
			ids[i], xs[i], ys[i] = node.ID, node.Spot.X, node.Spot.Y
		}
		_, err = tx.Exec(ctx, `UPDATE flow_node AS n SET board_id = $1::uuid, spot_x = positions.x, spot_y = positions.y
			FROM unnest($2::text[], $3::integer[], $4::integer[]) AS positions(id, x, y)
			WHERE n.workflow_id = $5::uuid AND n.id::text = positions.id`, destinationID, ids, xs, ys, id)
		return translate(err, "the workflow's members")
	})
}

func unlinkWorkflowBoundary(ctx context.Context, tx pgx.Tx, id, sourceID string) error {
	// Routes follow their successor rows. A limiter's second branch keeps its meaning only while
	// the first branch remains in place.
	if _, err := tx.Exec(ctx, `WITH boundary AS (
		SELECT edge.flow_node_id, edge.successor_id, edge.ordinal, source.type = 'limiter' AS limiter
		FROM flow_node_successor AS edge
		JOIN flow_node AS source ON source.id = edge.flow_node_id
		JOIN flow_node AS target ON target.id = edge.successor_id
		WHERE source.board_id = $2::uuid
		  AND (source.workflow_id IS NOT DISTINCT FROM $1::uuid) <> (target.workflow_id IS NOT DISTINCT FROM $1::uuid)
	), detached AS (
		DELETE FROM flow_node_successor AS edge USING boundary
		WHERE edge.flow_node_id = boundary.flow_node_id
		  AND (edge.successor_id = boundary.successor_id OR (boundary.limiter AND edge.ordinal > boundary.ordinal))
		RETURNING edge.flow_node_id
	)
	UPDATE flow_node SET title = title
	WHERE id IN (SELECT flow_node_id FROM detached) AND workflow_id IS DISTINCT FROM $1::uuid`, id, sourceID); err != nil {
		return translate(err, "links to flow nodes on the source board")
	}

	// Value cards can only use schemas on their own board. Task output and context group schemas are store-wide.
	_, err := tx.Exec(ctx, `UPDATE flow_node AS value SET value_type = ''
		FROM flow_node AS schema
		WHERE value.board_id = $2::uuid AND value.value_type = schema.id::text
		  AND (value.workflow_id IS NOT DISTINCT FROM $1::uuid) <> (schema.workflow_id IS NOT DISTINCT FROM $1::uuid)`, id, sourceID)
	return translate(err, "value types on the source board")
}
