package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"html/template"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"time"

	_ "github.com/glebarez/go-sqlite"
)

type Note struct {
	ID    int
	Title string
	Text  string
	Color string
	Type  string

	IsPinned   bool
	IsArchived bool
	IsTrashed  bool

	SortOrder int

	CreatedAt time.Time
}

var db *sql.DB

func main() {

	dbPath := os.Getenv("DB_PATH")
	if dbPath == "" {
		if _, err := os.Stat("/.dockerenv"); err == nil {
			dbPath = "/var/opt/gKeepin/gkeepin.db"
		} else {
			dbPath = "./gkeepin.db"
		}
	}

	dbDir := filepath.Dir(dbPath)

	if err := os.MkdirAll(dbDir, os.ModePerm); err != nil {
		log.Fatal(err)
	}

	var err error

	db, err = sql.Open("sqlite", dbPath)
	if err != nil {
		log.Fatalf("Ошибка подключения к базе данных: %v", err)
	}

	defer func() {
		if err := db.Close(); err != nil {
			log.Printf("Ошибка закрытия базы данных: %v", err)
		} else {
			log.Println("База данных закрыта")
		}
	}()

	// Настройка пула соединений
	db.SetMaxOpenConns(25)
	db.SetMaxIdleConns(5)
	db.SetConnMaxLifetime(5 * time.Minute)

	schema := `
CREATE TABLE IF NOT EXISTS notes (
	id INTEGER PRIMARY KEY AUTOINCREMENT,

	title TEXT DEFAULT '',
	text TEXT NOT NULL,

	color TEXT DEFAULT 'bg-white',
	type TEXT DEFAULT 'text',

	is_pinned INTEGER DEFAULT 0,
	is_archived INTEGER DEFAULT 0,
	is_trashed INTEGER DEFAULT 0,

	sort_order INTEGER DEFAULT 0,

	created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
`

	if _, err := db.Exec(schema); err != nil {
		log.Fatal(err)
	}

	// миграции старых баз

	_, _ = db.Exec("ALTER TABLE notes ADD COLUMN title TEXT DEFAULT ''")
	_, _ = db.Exec("ALTER TABLE notes ADD COLUMN type TEXT DEFAULT 'text'")
	_, _ = db.Exec("ALTER TABLE notes ADD COLUMN sort_order INTEGER DEFAULT 0")

	// НАСТРОЙКА РАЗДАЧИ СТАТИКИ (CSS, JS)
	fs := http.FileServer(http.Dir("web/static"))
	// ДОБАВЛЯЕМ "GET " перед путем, чтобы убрать конфликт с "GET /"
	http.Handle("GET /static/", http.StripPrefix("/static/", fs))

	http.HandleFunc("GET /", handleIndex)

	http.HandleFunc("POST /api/notes", handleCreate)

	http.HandleFunc("POST /api/notes/update-action", handleUpdateAction)

	http.HandleFunc("POST /api/notes/delete", handleDelete)

	http.HandleFunc("POST /api/notes/reorder", handleReorder)

	// REST API endpoints для Android приложения

	// GET /api/notes — получить список всех заметок
	http.HandleFunc("GET /api/notes", handleListNotes)

	// GET /api/notes/{id} — получить одну заметку по ID
	http.HandleFunc("GET /api/notes/", handleGetNote)

	// PUT /api/notes/{id} — обновить заметку
	http.HandleFunc("PUT /api/notes/", handleUpdateNote)

	// DELETE /api/notes/{id} — удалить заметку по ID
	http.HandleFunc("DELETE /api/notes/", handleDeleteNoteByID)

	// POST /api/notes/archive — архивировать заметку
	http.HandleFunc("POST /api/notes/archive", handleArchive)

	// POST /api/notes/unarchive — восстановить из архива
	http.HandleFunc("POST /api/notes/unarchive", handleUnarchive)

	// POST /api/notes/trash — переместить в корзину
	http.HandleFunc("POST /api/notes/trash", handleMoveToTrash)

	// POST /api/notes/restore — восстановить из корзины
	http.HandleFunc("POST /api/notes/restore", handleRestoreFromTrash)

	port := os.Getenv("PORT")

	if port == "" {
		port = "8080"
	} else if !isValidPort(port) { // Функция проверки порта определена ниже
		log.Fatalf("Некорректный порт: %s", port)
	}

	fmt.Printf("gKeepin запущен на порту: %s\n", port)

	srv := &http.Server{
		Addr:         ":" + port,
		ReadTimeout:  15 * time.Second,
		WriteTimeout: 15 * time.Second,
		IdleTimeout:  60 * time.Second,
	}

	if err := srv.ListenAndServe(); err != nil {
		log.Fatalf("Ошибка сервера: %v", err)
	}
}
func handleIndex(w http.ResponseWriter, r *http.Request) {

	rows, err := db.Query(`
		SELECT
			id,
			title,
			text,
			color,
			type,
			is_pinned,
			is_archived,
			is_trashed,
			sort_order,
			created_at
		FROM notes
		ORDER BY
			is_pinned DESC,
			sort_order ASC,
			created_at DESC
	`)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	defer rows.Close()

	var notes []Note

	for rows.Next() {

		var n Note
		var pinned int
		var archived int
		var trashed int

		err := rows.Scan(
			&n.ID,
			&n.Title,
			&n.Text,
			&n.Color,
			&n.Type,
			&pinned,
			&archived,
			&trashed,
			&n.SortOrder,
			&n.CreatedAt,
		)

		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		n.IsPinned = pinned == 1
		n.IsArchived = archived == 1
		n.IsTrashed = trashed == 1

		notes = append(notes, n)
	}

	if err := rows.Err(); err != nil {
		http.Error(w, "Ошибка чтения строк: "+err.Error(), http.StatusInternalServerError)
		return
	}

	tmpl, err := template.ParseFiles("web/templates/index.html")
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "text/html; charset=utf-8")

	if err := tmpl.Execute(w, notes); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
	}
}

func handleCreate(w http.ResponseWriter, r *http.Request) {

	title := r.FormValue("title")
	text := r.FormValue("text")

	if title == "" || text == "" { // Исправлено: теперь отклоняет, если хотя бы одно поле пусто
		http.Redirect(w, r, "/", http.StatusSeeOther)
		return
	}

	color := r.FormValue("color")
	if color == "" {
		color = "bg-white"
	}

	noteType := r.FormValue("type")
	if noteType == "" {
		noteType = "text"
	}

	var nextOrder int

	err := db.QueryRow(`
		SELECT COALESCE(MAX(sort_order), -1) + 1
		FROM notes
	`).Scan(&nextOrder)

	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	_, err = db.Exec(`
		INSERT INTO notes
		(
			title,
			text,
			color,
			type,
			sort_order
		)
		VALUES
		(
			?,
			?,
			?,
			?,
			?
		)
	`,
		title,
		text,
		color,
		noteType,
		nextOrder,
	)

	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	http.Redirect(w, r, "/", http.StatusSeeOther)
}
func handleUpdateAction(w http.ResponseWriter, r *http.Request) {

	id := r.FormValue("id")
	action := r.FormValue("action")
	value := r.FormValue("value")

	switch action {

	case "pin":

		_, err := db.Exec(`
			UPDATE notes
			SET
				is_pinned = ?,
				is_archived = 0,
				is_trashed = 0
			WHERE id = ?
		`, value, id)

		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

	case "archive":

		_, err := db.Exec(`
			UPDATE notes
			SET
				is_archived = ?,
				is_pinned = 0,
				is_trashed = 0
			WHERE id = ?
		`, value, id)

		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

	case "trash":

		_, err := db.Exec(`
			UPDATE notes
			SET
				is_trashed = ?,
				is_pinned = 0,
				is_archived = 0
			WHERE id = ?
		`, value, id)

		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

	case "color":

		_, err := db.Exec(`
			UPDATE notes
			SET color = ?
			WHERE id = ?
		`, value, id)

		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

	case "text":

		_, err := db.Exec(`
			UPDATE notes
			SET text = ?
			WHERE id = ?
		`, value, id)

		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

	case "edit":

		title := r.FormValue("title")

		_, err := db.Exec(`
			UPDATE notes
			SET
				title = ?,
				text = ?
			WHERE id = ?
		`, title, value, id)

		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

	default:

		http.Error(w, "unknown action", http.StatusBadRequest)
		return
	}

	w.WriteHeader(http.StatusOK)
}

func handleDelete(w http.ResponseWriter, r *http.Request) {

	id := r.FormValue("id")

	_, err := db.Exec(`
		DELETE FROM notes
		WHERE id = ?
	`, id)

	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	w.WriteHeader(http.StatusOK)
}

func isValidPort(port string) bool {
	parsed, err := strconv.Atoi(port)
	if err != nil || parsed <= 0 || parsed > 65535 {
		return false
	}
	return true
}

func handleReorder(w http.ResponseWriter, r *http.Request) {

	var ids []int

	err := json.NewDecoder(r.Body).Decode(&ids)
	if err != nil {
		http.Error(w, "Некорректный JSON: "+err.Error(), http.StatusBadRequest)
		return
	}

	if len(ids) == 0 {
		w.WriteHeader(http.StatusOK)
		return
	}

	tx, err := db.BeginTx(context.Background(), &sql.TxOptions{
		Isolation: sql.LevelReadCommitted,
	})
	if err != nil {
		http.Error(w, "Ошибка начала транзакции: "+err.Error(), http.StatusInternalServerError)
		return
	}

	stmt, err := tx.PrepareContext(context.Background(), `
		UPDATE notes
		SET sort_order = ?
		WHERE id = ?
	`)
	if err != nil {
		tx.Rollback()
		http.Error(w, "Ошибка подготовки запроса: "+err.Error(), http.StatusInternalServerError)
		return
	}

	for order, id := range ids {

		res, err := stmt.ExecContext(context.Background(), order, id)
		if err != nil {
			tx.Rollback()
			http.Error(w, "Ошибка выполнения запроса: "+err.Error(), http.StatusInternalServerError)
			return
		}

		rowsAffected, _ := res.RowsAffected()
		if rowsAffected == 0 {
			log.Printf("Заметка с ID %d не найдена", id)
		}
	}

	err = tx.Commit()
	if err != nil {
		http.Error(w, "Ошибка коммита транзакции: "+err.Error(), http.StatusInternalServerError)
		return
	}

	w.WriteHeader(http.StatusOK)
}

// handleListNotes — GET /api/notes (список всех заметок)
func handleListNotes(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	rows, err := db.Query(`
		SELECT
			id,
			title,
			text,
			color,
			type,
			is_pinned,
			is_archived,
			is_trashed,
			sort_order,
			created_at
		FROM notes
		ORDER BY
			is_pinned DESC,
			sort_order ASC,
			created_at DESC
	`)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	defer rows.Close()

	var notes []Note

	for rows.Next() {
		var n Note
		var pinned int
		var archived int
		var trashed int

		err := rows.Scan(
			&n.ID,
			&n.Title,
			&n.Text,
			&n.Color,
			&n.Type,
			&pinned,
			&archived,
			&trashed,
			&n.SortOrder,
			&n.CreatedAt,
		)

		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		n.IsPinned = pinned == 1
		n.IsArchived = archived == 1
		n.IsTrashed = trashed == 1

		notes = append(notes, n)
	}

	if err := rows.Err(); err != nil {
		http.Error(w, "Ошибка чтения строк: "+err.Error(), http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	if err := json.NewEncoder(w).Encode(notes); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
	}
}

// handleGetNote — GET /api/notes/{id} (одна заметка)
func handleGetNote(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	idStr := r.URL.Path[len("/api/notes/"):]
	id, err := strconv.Atoi(idStr)
	if err != nil {
		http.Error(w, "Некорректный ID", http.StatusBadRequest)
		return
	}

	var note Note
	err = db.QueryRow(`
		SELECT
			id,
			title,
			text,
			color,
			type,
			is_pinned,
			is_archived,
			is_trashed,
			sort_order,
			created_at
		FROM notes
		WHERE id = ?
	`, id).Scan(
		&note.ID,
		&note.Title,
		&note.Text,
		&note.Color,
		&note.Type,
		&note.IsPinned,
		&note.IsArchived,
		&note.IsTrashed,
		&note.SortOrder,
		&note.CreatedAt,
	)

	if err == sql.ErrNoRows {
		http.Error(w, "Заметка не найдена", http.StatusNotFound)
		return
	}
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	if err := json.NewEncoder(w).Encode(note); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
	}
}

// handleUpdateNote — PUT /api/notes/{id} (обновление заметки)
func handleUpdateNote(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPut {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	idStr := r.URL.Path[len("/api/notes/"):]
	id, err := strconv.Atoi(idStr)
	if err != nil {
		http.Error(w, "Некорректный ID", http.StatusBadRequest)
		return
	}

	var updateData struct {
		Title    string `json:"title"`
		Text     string `json:"text"`
		Color    string `json:"color"`
		Pinned   *bool  `json:"pinned"`
		Archived *bool  `json:"archived"`
		Trashed  *bool  `json:"trashed"`
	}

	if err := json.NewDecoder(r.Body).Decode(&updateData); err != nil {
		http.Error(w, "Некорректный JSON", http.StatusBadRequest)
		return
	}

	tx, err := db.BeginTx(context.Background(), &sql.TxOptions{
		Isolation: sql.LevelReadCommitted,
	})
	if err != nil {
		http.Error(w, "Ошибка транзакции: "+err.Error(), http.StatusInternalServerError)
		return
	}

	stmt, err := tx.PrepareContext(context.Background(), `
		UPDATE notes
		SET
			title = COALESCE(?, title),
			text = COALESCE(?, text),
			color = COALESCE(?, color),
			is_pinned = COALESCE(?, is_pinned),
			is_archived = COALESCE(?, is_archived),
			is_trashed = COALESCE(?, is_trashed)
		WHERE id = ?
	`)
	if err != nil {
		tx.Rollback()
		http.Error(w, "Ошибка подготовки запроса: "+err.Error(), http.StatusInternalServerError)
		return
	}

	_, err = stmt.ExecContext(context.Background(),
		func() interface{} {
			if updateData.Title != "" {
				return updateData.Title
			}
			return nil
		}(),
		func() interface{} {
			if updateData.Text != "" {
				return updateData.Text
			}
			return nil
		}(),
		func() interface{} {
			if updateData.Color != "" {
				return updateData.Color
			}
			return nil
		}(),
		updateData.Pinned,
		updateData.Archived,
		updateData.Trashed,
		id,
	)

	if err != nil {
		tx.Rollback()
		http.Error(w, "Ошибка обновления: "+err.Error(), http.StatusInternalServerError)
		return
	}

	err = tx.Commit()
	if err != nil {
		tx.Rollback()
		http.Error(w, "Ошибка коммита: "+err.Error(), http.StatusInternalServerError)
		return
	}

	w.WriteHeader(http.StatusOK)
}

// handleDeleteNoteByID — DELETE /api/notes/{id} (удаление по ID)
func handleDeleteNoteByID(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodDelete {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	idStr := r.URL.Path[len("/api/notes/"):]
	id, err := strconv.Atoi(idStr)
	if err != nil {
		http.Error(w, "Некорректный ID", http.StatusBadRequest)
		return
	}

	result, err := db.Exec(`
		DELETE FROM notes
		WHERE id = ?
	`, id)

	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	rowsAffected, _ := result.RowsAffected()
	if rowsAffected == 0 {
		http.Error(w, "Заметка не найдена", http.StatusNotFound)
		return
	}

	w.WriteHeader(http.StatusOK)
}

// handleArchive — POST /api/notes/archive (архивирование)
func handleArchive(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	var data struct {
		ID     int    `json:"id"`
		Action string `json:"action"` // "archive" или "unarchive"
	}

	if err := json.NewDecoder(r.Body).Decode(&data); err != nil {
		http.Error(w, "Некорректный JSON", http.StatusBadRequest)
		return
	}

	query := `UPDATE notes SET is_archived = ?, is_pinned = 0, is_trashed = 0 WHERE id = ?`
	if data.Action == "unarchive" {
		query = `UPDATE notes SET is_archived = ?, is_pinned = COALESCE(is_pinned, 0), is_trashed = 0 WHERE id = ?`
	}

	result, err := db.Exec(query, data.ID, data.ID)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	rowsAffected, _ := result.RowsAffected()
	if rowsAffected == 0 {
		http.Error(w, "Заметка не найдена", http.StatusNotFound)
		return
	}

	w.WriteHeader(http.StatusOK)
}

// handleMoveToTrash — POST /api/notes/trash (в корзину)
func handleMoveToTrash(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	var data struct {
		ID     int    `json:"id"`
		Action string `json:"action"` // "trash" или "restore"
	}

	if err := json.NewDecoder(r.Body).Decode(&data); err != nil {
		http.Error(w, "Некорректный JSON", http.StatusBadRequest)
		return
	}

	query := `UPDATE notes SET is_trashed = ?, is_pinned = 0, is_archived = 0 WHERE id = ?`
	if data.Action == "restore" {
		query = `UPDATE notes SET is_trashed = ?, is_pinned = COALESCE(is_pinned, 0), is_archived = COALESCE(is_archived, 0) WHERE id = ?`
	}

	result, err := db.Exec(query, data.ID, data.ID)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	rowsAffected, _ := result.RowsAffected()
	if rowsAffected == 0 {
		http.Error(w, "Заметка не найдена", http.StatusNotFound)
		return
	}

	w.WriteHeader(http.StatusOK)
}

// handleUnarchive — POST /api/notes/unarchive (восстановление из архива)
func handleUnarchive(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	var data struct {
		ID int `json:"id"`
	}

	if err := json.NewDecoder(r.Body).Decode(&data); err != nil {
		http.Error(w, "Некорректный JSON", http.StatusBadRequest)
		return
	}

	result, err := db.Exec(`
		UPDATE notes
		SET is_archived = ?, is_pinned = COALESCE(is_pinned, 0), is_trashed = 0
		WHERE id = ?
	`, 0, data.ID)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	rowsAffected, _ := result.RowsAffected()
	if rowsAffected == 0 {
		http.Error(w, "Заметка не найдена", http.StatusNotFound)
		return
	}

	w.WriteHeader(http.StatusOK)
}

// handleRestoreFromTrash — POST /api/notes/restore (восстановление из корзины)
func handleRestoreFromTrash(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	var data struct {
		ID int `json:"id"`
	}

	if err := json.NewDecoder(r.Body).Decode(&data); err != nil {
		http.Error(w, "Некорректный JSON", http.StatusBadRequest)
		return
	}

	result, err := db.Exec(`
		UPDATE notes
		SET is_trashed = ?, is_pinned = COALESCE(is_pinned, 0), is_archived = COALESCE(is_archived, 0)
		WHERE id = ?
	`, 0, data.ID)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	rowsAffected, _ := result.RowsAffected()
	if rowsAffected == 0 {
		http.Error(w, "Заметка не найдена", http.StatusNotFound)
		return
	}

	w.WriteHeader(http.StatusOK)
}
