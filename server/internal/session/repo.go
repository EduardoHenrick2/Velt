// server/internal/session/repo.go
//
// Repo implementations: PostgreSQL (GormRepo) and in memory (MemRepo, for
// tests and for a server without a database, which has no accounts anyway).
package session

import (
	"context"
	"sync"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// row maps the refresh_tokens table (server/db/schema.sql).
type row struct {
	ID                string     `gorm:"column:id;type:uuid;primaryKey"`
	UserID            string     `gorm:"column:user_id;type:uuid"`
	FamilyID          string     `gorm:"column:family_id;type:uuid"`
	TokenHash         string     `gorm:"column:token_hash"`
	CreatedAt         time.Time  `gorm:"column:created_at"`
	ExpiresAt         time.Time  `gorm:"column:expires_at"`
	AbsoluteExpiresAt time.Time  `gorm:"column:absolute_expires_at"`
	UsedAt            *time.Time `gorm:"column:used_at"`
	RevokedAt         *time.Time `gorm:"column:revoked_at"`
}

func (row) TableName() string { return "refresh_tokens" }

func (r row) record() *Record {
	rec := Record(r)
	return &rec
}

// GormRepo stores sessions in PostgreSQL.
type GormRepo struct{ DB *gorm.DB }

// InTx implements Repo.
func (g GormRepo) InTx(ctx context.Context, fn func(Tx) error) error {
	return g.DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		return fn(gormTx{tx})
	})
}

type gormTx struct{ db *gorm.DB }

func (t gormTx) FindByHash(hash string) (*Record, error) {
	var r row
	res := t.db.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("token_hash = ?", hash).Limit(1).Find(&r)
	if res.Error != nil {
		return nil, res.Error
	}
	if res.RowsAffected == 0 {
		return nil, nil
	}
	return r.record(), nil
}

func (t gormTx) Insert(rec Record) error {
	r := row(rec)
	return t.db.Create(&r).Error
}

func (t gormTx) MarkUsed(id string, at time.Time) error {
	return t.db.Model(&row{}).Where("id = ?", id).Update("used_at", at).Error
}

func (t gormTx) RevokeFamily(familyID string, at time.Time) error {
	return t.db.Model(&row{}).Where("family_id = ? AND revoked_at IS NULL", familyID).Update("revoked_at", at).Error
}

// MemRepo keeps sessions in memory. InTx holds one lock for the whole
// transaction, which gives the same serialization as FOR UPDATE.
type MemRepo struct {
	mu   sync.Mutex
	recs map[string]*Record // by id
}

// NewMemRepo returns an empty MemRepo.
func NewMemRepo() *MemRepo { return &MemRepo{recs: make(map[string]*Record)} }

// InTx implements Repo. On error, changes made by fn are rolled back.
func (m *MemRepo) InTx(_ context.Context, fn func(Tx) error) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	backup := make(map[string]Record, len(m.recs))
	for id, rec := range m.recs {
		backup[id] = *rec
	}
	if err := fn(memTx{m}); err != nil {
		m.recs = make(map[string]*Record, len(backup))
		for id, rec := range backup {
			rec := rec
			m.recs[id] = &rec
		}
		return err
	}
	return nil
}

// Records returns a copy of everything stored (tests).
func (m *MemRepo) Records() []Record {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]Record, 0, len(m.recs))
	for _, rec := range m.recs {
		out = append(out, *rec)
	}
	return out
}

type memTx struct{ m *MemRepo }

func (t memTx) FindByHash(hash string) (*Record, error) {
	for _, rec := range t.m.recs {
		if rec.TokenHash == hash {
			c := *rec
			return &c, nil
		}
	}
	return nil, nil
}

func (t memTx) Insert(rec Record) error {
	t.m.recs[rec.ID] = &rec
	return nil
}

func (t memTx) MarkUsed(id string, at time.Time) error {
	if rec := t.m.recs[id]; rec != nil {
		rec.UsedAt = &at
	}
	return nil
}

func (t memTx) RevokeFamily(familyID string, at time.Time) error {
	for _, rec := range t.m.recs {
		if rec.FamilyID == familyID && rec.RevokedAt == nil {
			at := at
			rec.RevokedAt = &at
		}
	}
	return nil
}
