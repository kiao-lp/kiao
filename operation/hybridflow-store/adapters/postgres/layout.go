package postgres

import (
	"context"

	"github.com/jackc/pgx/v5"
	"kiao/hybridflow-store/core/entities"
)

func (s *BoardStore) PlaceCards(ctx context.Context, boardID string, moves []entities.CardPlacement, actor string) error {
	return inTx(ctx, s.pool, actor, func(tx pgx.Tx) error {
		for _, m := range moves {
			var w, h *int
			if m.Size != nil {
				w, h = &m.Size.W, &m.Size.H
			}
			result, err := tx.Exec(ctx, `UPDATE flow_node SET spot_x=$1,spot_y=$2,
				size_w=coalesce($3::int,size_w),size_h=CASE WHEN $3::int IS NULL THEN size_h ELSE nullif($4::int,0) END
				WHERE id=$5 AND board_id=$6 AND revision=$7 AND NOT archived`, m.Spot.X, m.Spot.Y, w, h, m.ID, boardID, m.Revision)
			if err != nil {
				return translate(err, "card layout")
			}
			if result.RowsAffected() != 1 {
				return entities.Conflictf("card %s is missing from this board or has changed since revision %d", m.ID, m.Revision)
			}
		}
		return nil
	})
}
