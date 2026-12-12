# Canvas
Online pixel art canvas. Here you can draw with simple pencil, choose color and brush size. Thats all. Also server can store history of a drawings, so as administrator you can export history of canvas to video file.

## Preview

![Canvas](<img/Canvas - Sudden meeting.png>)

## Database
To initialize database we need to create table of canvas pixels and historical table of all cahnges: 

```sql
CREATE USER canvas_user WITH PASSWORD '*****';
CREATE DATABASE canvas OWNER canvas_user;

\c canvas

SET ROLE canvas_user;

CREATE TABLE canvas (
  x SMALLINT NOT NULL CHECK (x >= 0),
  y SMALLINT NOT NULL CHECK (y >= 0),
  color CHAR(7) NOT NULL CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),

  PRIMARY KEY (x, y)
);

CREATE TABLE history (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  painted_at BIGINT NOT NULL,

  x SMALLINT NOT NULL CHECK (x >= 0),
  y SMALLINT NOT NULL CHECK (y >= 0),
  color CHAR(7) NOT NULL CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  brush_size SMALLINT NOT NULL DEFAULT 1 CHECK (brush_size >= 1)
);

CREATE INDEX IF NOT EXISTS history_painted_at_idx
  ON history (painted_at, id);

RESET ROLE;
```

## Usage
Initially we do need to install dependencies and create `.env` file. To begin, simply copy and extend an example form `.env.example`. Then install dependencies and run server:

```zsh
npm i
npm start
```

Server will be opened at selected host and port from `.env` file. Also to generate and view history of canvas, you do need to install python dependencies to run `history.py` script:

```zsh
pip install -r requirements.txt
python3 history.py
```

## History
Guess you can view a history of drawings on releases tab. 
