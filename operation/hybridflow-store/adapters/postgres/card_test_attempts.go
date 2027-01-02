package postgres

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/jackc/pgx/v5"
	"kiao/hybridflow-store/core/entities"
)

func (s *BoardStore) StartCardTestCampaign(ctx context.Context, node string, start entities.CardTestCampaignStart) error {
	return inTx(ctx, s.pool, "", func(tx pgx.Tx) error {
		var current int64
		err := tx.QueryRow(ctx, `SELECT revision FROM flow_node
			WHERE id = $1 AND card_tests @> (
				SELECT jsonb_agg(jsonb_build_object('id', test_id)) FROM unnest($2::text[]) AS test_id
			) FOR UPDATE`, node, start.TestIDs).Scan(&current)
		if err != nil {
			return translate(err, "the card tests")
		}
		if current != start.Revision {
			return entities.Conflictf("the card changed before the tests started")
		}
		var quickTest *string
		if start.First != nil {
			quickTest = &start.First.TestID
		}
		result, err := tx.Exec(ctx, `INSERT INTO card_test_campaign
			(flow_node_id, id, started_at, expires_at, quick_test_id, plan)
			SELECT $1, $2, $3, $4, $5::text, $6
			WHERE NOT EXISTS (
				SELECT 1 FROM card_test_campaign WHERE flow_node_id = $1 AND expires_at > now()
				AND (quick_test_id IS NULL OR $5::text IS NULL OR quick_test_id = $5)
			)`, node, start.ID, start.StartedAt, start.ExpiresAt, quickTest, start.Plan)
		if err != nil {
			return err
		}
		if result.RowsAffected() == 0 {
			return entities.Conflictf("this card already has tests running")
		}
		if attempt := start.First; attempt != nil {
			_, err = tx.Exec(ctx, `INSERT INTO card_test_attempt
				(flow_node_id, campaign_id, test_id, attempt_id, expires_at, evidence)
				VALUES ($1, $2, $3, $4, $5, $6)`, node, start.ID, attempt.TestID, attempt.ID, attempt.ExpiresAt, attempt.Evidence)
		}
		return err
	})
}

func (s *BoardStore) StartCampaignAttempt(ctx context.Context, node, campaign string, start entities.CardTestAttemptStart) error {
	// Renew the campaign only for the current attempt. The card lock is shared with campaign
	// starts so an expired campaign cannot resume after another worker has reserved the card.
	result, err := s.pool.Exec(ctx, `WITH card AS (
			SELECT id FROM flow_node WHERE id = $1 FOR UPDATE
		), reserved AS (
			UPDATE card_test_campaign c SET expires_at = $5 FROM card
			WHERE c.flow_node_id = card.id AND c.id = $2 AND c.quick_test_id IS NULL AND c.expires_at > clock_timestamp()
			RETURNING c.flow_node_id, c.id
		)
		INSERT INTO card_test_attempt (flow_node_id, campaign_id, test_id, attempt_id, expires_at, evidence)
		SELECT flow_node_id, id, $3, $4, $5, $6 FROM reserved
		ON CONFLICT (flow_node_id, attempt_id) DO UPDATE SET attempt_id = excluded.attempt_id
		WHERE card_test_attempt.campaign_id = excluded.campaign_id`,
		node, campaign, start.TestID, start.ID, start.ExpiresAt, start.Evidence)
	if err == nil && result.RowsAffected() == 0 {
		return entities.Conflictf("the campaign is no longer running")
	}
	return err
}

func (s *BoardStore) ReadLatestCardTestAttempt(ctx context.Context, node, test string) (json.RawMessage, error) {
	var evidence json.RawMessage
	err := s.pool.QueryRow(ctx, `SELECT a.evidence FROM card_test_campaign c
		JOIN card_test_attempt a ON a.flow_node_id = c.flow_node_id AND a.campaign_id = c.id
		WHERE c.flow_node_id = $1 AND c.quick_test_id = $2 ORDER BY c.cursor DESC LIMIT 1`,
		node, test).Scan(&evidence)
	if errors.Is(err, pgx.ErrNoRows) {
		return json.RawMessage("null"), nil
	}
	return evidence, err
}

func (s *BoardStore) ReadCardTestAttempt(ctx context.Context, node, attempt string) (json.RawMessage, error) {
	var evidence json.RawMessage
	err := s.pool.QueryRow(ctx, `SELECT evidence FROM card_test_attempt WHERE flow_node_id = $1 AND attempt_id = $2`,
		node, attempt).Scan(&evidence)
	return evidence, translate(err, "the test attempt")
}

func (s *BoardStore) FinishCardTestAttempt(ctx context.Context, node, attempt string, evidence json.RawMessage) error {
	// Retrying an acknowledged write must leave any subsequent manual verdict intact.
	_, err := s.pool.Exec(ctx, `WITH finished AS (
			UPDATE card_test_attempt SET evidence = $3, expires_at = NULL
			WHERE flow_node_id = $1 AND attempt_id = $2 AND expires_at IS NOT NULL
			RETURNING campaign_id
		)
		UPDATE card_test_campaign SET expires_at = NULL
		WHERE flow_node_id = $1 AND quick_test_id IS NOT NULL AND id IN (SELECT campaign_id FROM finished)`,
		node, attempt, evidence)
	return err
}

func (s *BoardStore) FinishCardTestEvaluation(ctx context.Context, node, attempt string, evaluation json.RawMessage) error {
	_, err := s.pool.Exec(ctx, `UPDATE card_test_attempt SET evidence = jsonb_set(evidence, '{evaluation}', $3)
		WHERE flow_node_id = $1 AND attempt_id = $2 AND evidence#>>'{evaluation,state}' = 'running'`, node, attempt, evaluation)
	return err
}

func (s *BoardStore) ReviewCardTestAttempt(ctx context.Context, node, test, attempt string, review json.RawMessage) (json.RawMessage, error) {
	var evidence json.RawMessage
	err := s.pool.QueryRow(ctx, `UPDATE card_test_attempt SET evidence = jsonb_set(evidence, '{review}', $4)
		WHERE flow_node_id = $1 AND test_id = $2 AND attempt_id = $3 AND expires_at IS NULL RETURNING evidence`,
		node, test, attempt, review).Scan(&evidence)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, entities.Conflictf("the attempt is still running or no longer exists")
	}
	return evidence, err
}

const campaignColumns = `c.id, c.cursor, c.started_at, c.expires_at, COALESCE(c.quick_test_id, ''), c.plan,
	(SELECT count(*) FROM card_test_attempt a
		WHERE a.flow_node_id = c.flow_node_id AND a.campaign_id = c.id AND a.expires_at IS NULL)`

func campaignFields(c *entities.CardTestCampaignRecord) []any {
	return []any{&c.ID, &c.Cursor, &c.StartedAt, &c.ExpiresAt, &c.QuickTestID, &c.Plan, &c.Completed}
}

func (s *BoardStore) ListCardTestCampaigns(ctx context.Context, node string, before int64) ([]entities.CardTestCampaignRecord, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+campaignColumns+` FROM card_test_campaign c
		WHERE c.flow_node_id = $1 AND ($2::bigint = 0 OR c.cursor < $2)
		ORDER BY c.cursor DESC LIMIT 21`, node, before)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (entities.CardTestCampaignRecord, error) {
		var record entities.CardTestCampaignRecord
		err := row.Scan(campaignFields(&record)...)
		return record, err
	})
}

func (s *BoardStore) ReadCardTestCampaign(ctx context.Context, node, campaign string) (entities.CardTestCampaignRecord, error) {
	var record entities.CardTestCampaignRecord
	err := s.pool.QueryRow(ctx, `SELECT `+campaignColumns+`, COALESCE((
		SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
			'id', a.attempt_id, 'testId', a.test_id, 'variantId', COALESCE(e->>'variantId', 'card'),
			'repetition', COALESCE(e->'repetition', '1'::jsonb), 'state', e->'state',
			'startedAt', e->'startedAt', 'expiresAt', a.expires_at, 'durationMs', e->'durationMs', 'costUSD', e->'costUSD',
			'manualVerdict', e#>'{review,verdict}', 'evaluationState', e#>'{evaluation,state}',
			'caseFingerprint', e->'caseFingerprint', 'responseFingerprint', e->'responseFingerprint'
		)) ORDER BY (e->>'startedAt')::timestamptz, a.attempt_id)
		FROM card_test_attempt a CROSS JOIN LATERAL (SELECT a.evidence AS e) AS evidence
		WHERE a.flow_node_id = c.flow_node_id AND a.campaign_id = c.id
	), '[]'::jsonb)
	FROM card_test_campaign c WHERE c.flow_node_id = $1 AND c.id = $2`, node, campaign).
		Scan(append(campaignFields(&record), &record.Attempts)...)
	return record, translate(err, "the test campaign")
}

func (s *BoardStore) FinishCardTestCampaign(ctx context.Context, node, campaign string) error {
	_, err := s.pool.Exec(ctx, `UPDATE card_test_campaign SET expires_at = NULL
		WHERE flow_node_id = $1 AND id = $2 AND quick_test_id IS NULL`, node, campaign)
	return err
}
