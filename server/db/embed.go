// server/db/embed.go
//
// Package db embeds schema.sql in the server binary, so the distroless image
// needs no extra files to create the tables.
package db

import _ "embed"

// Schema is the content of schema.sql: idempotent DDL for the initial tables.
//
//go:embed schema.sql
var Schema string
