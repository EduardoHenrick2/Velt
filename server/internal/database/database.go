// server/internal/database/database.go
//
// Package database opens the PostgreSQL connection (GORM) and applies the
// embedded schema (server/db/schema.sql) at startup.
package database

import (
	"context"
	"fmt"
	"log"
	"os"
	"time"

	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"velt/server/db"
)

const (
	connectTimeout = 30 * time.Second
	retryEvery     = 1 * time.Second

	// schemaLockID serializes Migrate across instances starting at once
	// (arbitrary constant, unique to Velt within the database).
	schemaLockID int64 = 0x56454C54 // "VELT"
)

// Open connects to PostgreSQL and waits until it answers, up to connectTimeout:
// with `docker compose up` the database may still be starting when the server
// is. The URL carries the password, so it is never logged or put in errors.
func Open(ctx context.Context, databaseURL string) (*gorm.DB, error) {
	gormLogger := logger.New(log.New(os.Stderr, "", log.LstdFlags), logger.Config{
		SlowThreshold:             500 * time.Millisecond,
		LogLevel:                  logger.Warn,
		IgnoreRecordNotFoundError: true,
		// Statements keep their $1 placeholders: password hashes and emails
		// never reach the logs.
		ParameterizedQueries: true,
	})

	var lastErr error
	deadline := time.Now().Add(connectTimeout)
	for {
		gdb, err := gorm.Open(postgres.Open(databaseURL), &gorm.Config{
			Logger: gormLogger,
			// Unique violations become gorm.ErrDuplicatedKey.
			TranslateError: true,
		})
		if err == nil {
			sqlDB, dbErr := gdb.DB()
			if dbErr == nil {
				sqlDB.SetMaxOpenConns(10)
				sqlDB.SetMaxIdleConns(5)
				sqlDB.SetConnMaxLifetime(30 * time.Minute)
				if dbErr = sqlDB.PingContext(ctx); dbErr == nil {
					return gdb, nil
				}
			}
			err = dbErr
		}
		lastErr = err
		if time.Now().After(deadline) {
			return nil, fmt.Errorf("database not reachable after %s: %w", connectTimeout, lastErr)
		}
		log.Printf("waiting for database: %v", lastErr)
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(retryEvery):
		}
	}
}

// Migrate applies the embedded schema. The schema is idempotent, so running it
// on every start is safe; the advisory lock keeps two instances starting at the
// same time from racing on CREATE statements.
func Migrate(ctx context.Context, gdb *gorm.DB) error {
	return gdb.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Exec("SELECT pg_advisory_xact_lock(?)", schemaLockID).Error; err != nil {
			return fmt.Errorf("schema lock: %w", err)
		}
		if err := tx.Exec(db.Schema).Error; err != nil {
			return fmt.Errorf("apply schema.sql: %w", err)
		}
		return nil
	})
}
