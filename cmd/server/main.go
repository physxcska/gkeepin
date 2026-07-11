package main

import (
	"database/sql"
	"fmt"
	"html/template"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"time"

	_ "github.com/glebarez/go-sqlite"
)

type Note struct {
	ID         int
	Title      string
	Text       string
	Color      string
	Type       string // 'text', 'markdown', 'list'
	IsPinned   bool
	IsArchived bool
	IsTrashed  bool
	CreatedAt  time.Time
}

var db *sql.DB

func main() {
	dbPath := os.Getenv("DB_PATH")
	if dbPath == "" {
		dbPath = "./gkeepin.db"
	}

	dbDir := filepath.Dir(dbPath)
	if err := os.MkdirAll(dbDir, os.ModePerm); err != nil {
		log.Fatalf("Не удалось создать директорию базы: %v", err)
	}

	var err error
	db, err = sql.Open("sqlite", dbPath)
	if err != nil {
		log.Fatalf("Ошибка подключения к SQLite: %v", err)
	}
	defer db.Close()

	schema := `
	CREATE TABLE IF NOT EXISTS notes (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		title TEXT DEFAULT '',
		text TEXT NOT NULL,
		color TEXT DEFAULT 'bg-[#fffdf6]',
		is_pinned INTEGER DEFAULT 0,
		is_archived INTEGER DEFAULT 0,
		is_trashed INTEGER DEFAULT 0,
		created_at DATETIME DEFAULT CURRENT_TIMESTAMP
	);`

	if _, err := db.Exec(schema); err != nil {
		log.Fatalf("Ошибка создания таблицы: %v", err)
	}

	_, _ = db.Exec("ALTER TABLE notes ADD COLUMN type TEXT DEFAULT 'text'")
	_, _ = db.Exec("ALTER TABLE notes ADD COLUMN title TEXT DEFAULT ''")

	http.HandleFunc("GET /", handleIndex)
	http.HandleFunc("POST /api/notes", handleCreate)
	http.HandleFunc("POST /api/notes/update-action", handleUpdateAction)
	http.HandleFunc("POST /api/notes/delete", handleDelete)

	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}

	fmt.Printf("Сервер gKeepin успешно запущен на порту :%s\n", port)
	if err := http.ListenAndServe(":"+port, nil); err != nil {
		log.Fatalf("Ошибка запуска сервера: %v", err)
	}
}

func handleIndex(w http.ResponseWriter, r *http.Request) {
	rows, err := db.Query("SELECT id, title, text, color, type, is_pinned, is_archived, is_trashed, created_at FROM notes ORDER BY is_pinned DESC, created_at DESC")
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	defer rows.Close()

	var notes []Note
	for rows.Next() {
		var n Note
		var p, a, t int
		if err := rows.Scan(&n.ID, &n.Title, &n.Text, &n.Color, &n.Type, &p, &a, &t, &n.CreatedAt); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		n.IsPinned = p == 1
		n.IsArchived = a == 1
		n.IsTrashed = t == 1
		notes = append(notes, n)
	}

	tmpl, err := template.ParseFiles("web/templates/index.html")
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	tmpl.Execute(w, notes)
}

func handleCreate(w http.ResponseWriter, r *http.Request) {
	title := r.FormValue("title")
	text := r.FormValue("text")
	if text == "" && title == "" {
		http.Redirect(w, r, "/", http.StatusSeeOther)
		return
	}
	color := r.FormValue("color")
	if color == "" {
		color = "bg-[#fffdf6]"
	}
	noteType := r.FormValue("type")
	if noteType == "" {
		noteType = "text"
	}

	_, err := db.Exec("INSERT INTO notes (title, text, color, type) VALUES (?, ?, ?, ?)", title, text, color, noteType)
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

	var query string
	switch action {
	case "pin":
		query = "UPDATE notes SET is_pinned = ?, is_archived = 0, is_trashed = 0 WHERE id = ?"
	case "archive":
		query = "UPDATE notes SET is_archived = ?, is_pinned = 0, is_trashed = 0 WHERE id = ?"
	case "trash":
		query = "UPDATE notes SET is_trashed = ?, is_pinned = 0, is_archived = 0 WHERE id = ?"
	case "color":
		query = "UPDATE notes SET color = ? WHERE id = ?"
	case "text":
		query = "UPDATE notes SET text = ? WHERE id = ?"
	case "edit": // ДОБАВЛЕНО: Редактирование заголовка и контента вместе
		title := r.FormValue("title")
		_, err := db.Exec("UPDATE notes SET title = ?, text = ? WHERE id = ?", title, value, id)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusOK)
		return
	default:
		http.Error(w, "Неверное действие", http.StatusBadRequest)
		return
	}

	_, err := db.Exec(query, value, id)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusOK)
}

func handleDelete(w http.ResponseWriter, r *http.Request) {
	id := r.FormValue("id")
	_, err := db.Exec("DELETE FROM notes WHERE id = ?", id)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusOK)
}
