package entities

import "math"

type CardPlacement struct {
	ID       string
	Revision int64
	Spot     Spot
	Size     *Size
}

func (s *Size) ValidateForCard(id string) error {
	if s != nil && (s.W < 1 || s.W > math.MaxInt32 || s.H < 0 || s.H > math.MaxInt32) {
		return Invalidf("card %s needs a positive width and nonnegative height in canvas pixels", id)
	}
	return nil
}

func ValidateLayout(moves []CardPlacement) error {
	if moves == nil {
		return Invalidf("layout needs a moves array")
	}
	seen := make(map[string]bool, len(moves))
	for _, m := range moves {
		if !ValidID(m.ID) || seen[m.ID] || m.Revision < 1 {
			return Invalidf("each placement needs a distinct card id and its positive revision: %q", m.ID)
		}
		seen[m.ID] = true
		if m.Spot.X < 0 || m.Spot.X > math.MaxInt32 || m.Spot.Y < 0 || m.Spot.Y > math.MaxInt32 {
			return Invalidf("card %s needs nonnegative 32-bit coordinates", m.ID)
		}
		if err := m.Size.ValidateForCard(m.ID); err != nil {
			return err
		}
	}
	return nil
}
