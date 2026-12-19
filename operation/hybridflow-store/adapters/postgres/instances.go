package postgres

import (
	"context"

	"github.com/jackc/pgx/v5"
	"kiao/hybridflow-store/core/entities"
)

type boardQuerier interface {
	Query(context.Context, string, ...any) (pgx.Rows, error)
}

func (s *BoardStore) ReadBoardContents(ctx context.Context, handle string) (*entities.BoardContents, error) {
	var contents entities.BoardContents
	err := pgx.BeginTxFunc(ctx, s.pool, pgx.TxOptions{AccessMode: pgx.ReadOnly, IsoLevel: pgx.RepeatableRead}, func(tx pgx.Tx) error {
		board, err := scanBoard(tx.QueryRow(ctx, `SELECT `+boardColumns+` FROM board WHERE id::text = $1 OR slug = $1 ORDER BY (id::text = $1) DESC LIMIT 1`, handle))
		if err != nil {
			return translate(err, "board "+handle)
		}
		contents.Board = *board
		contents.Workflows, err = listWorkflows(ctx, tx, board.ID)
		if err != nil {
			return err
		}
		contents.FlowNodes, err = listFlowNodes(ctx, tx, board.ID)
		return err
	})
	if err != nil {
		return nil, err
	}
	return &contents, nil
}

func (s *BoardStore) CreateBoardWithContents(ctx context.Context, board *entities.Board, groups []entities.Workflow, nodes []*entities.FlowNode, actor string) error {
	return inTx(ctx, s.pool, actor, func(tx pgx.Tx) error {
		if err := insertBoard(ctx, tx, board); err != nil {
			return err
		}
		for i := range groups {
			if err := insertWorkflow(ctx, tx, &groups[i]); err != nil {
				return err
			}
		}
		return insertFlowNodes(ctx, tx, nodes)
	})
}
