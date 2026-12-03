import io
import os
import secrets
import sqlite3
from contextlib import asynccontextmanager, closing, contextmanager
from datetime import date, datetime
from pathlib import Path
from typing import Annotated, Literal
from zoneinfo import ZoneInfo

from dotenv import load_dotenv
from fastapi import Cookie, FastAPI, File, HTTPException, Request, Response, UploadFile
from fastapi.staticfiles import StaticFiles
from PIL import Image, ImageOps, UnidentifiedImageError
from pydantic import BaseModel, StringConstraints

from . import ai, metro
from .search import ITEM_SELECT, rank
from .seed import seed

BASE = Path(__file__).resolve().parents[1]
load_dotenv(BASE / ".env")
DATA = Path(os.getenv("METRO_DATA_DIR", BASE / "data"))
PHOTOS = DATA / "photos"
PHOTOS.mkdir(parents=True, exist_ok=True)
OPERATOR_PIN = os.getenv("OPERATOR_PIN") or "metro-demo"
OPERATOR_TOKEN = secrets.token_urlsafe(32)
def TODAY():
    return datetime.now(ZoneInfo("Europe/Moscow")).date()
Short = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1200)]

try:
    from pillow_heif import register_heif_opener
    register_heif_opener()
except ImportError:
    pass


@contextmanager
def database():
    with closing(sqlite3.connect(DATA / "metro.sqlite3", timeout=8)) as conn, conn:
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys=ON")
        yield conn


def migrate_requests(db, schema):
    columns = {row["name"] for row in db.execute("PRAGMA table_info(requests)")}
    if not columns or "lost_until" in columns:
        return
    start = schema.index("CREATE TABLE IF NOT EXISTS requests")
    end = schema.index("CREATE INDEX IF NOT EXISTS request_owner", start)
    staging = schema[start:end].replace("requests (", "requests_new (", 1)
    db.execute("PRAGMA foreign_keys=OFF")
    db.execute("BEGIN")
    try:
        db.execute(staging)
        existing = "id,owner,description,lost_on,station_id,photo,status,item_id"
        db.execute(f"INSERT INTO requests_new ({existing}) SELECT {existing} FROM requests")
        db.execute("DROP TABLE requests")
        db.execute("ALTER TABLE requests_new RENAME TO requests")
        if db.execute("PRAGMA foreign_key_check").fetchone():
            raise sqlite3.IntegrityError("Invalid request references after migration")
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.execute("PRAGMA foreign_keys=ON")


@asynccontextmanager
async def lifespan(app):
    with database() as db:
        db.execute("PRAGMA journal_mode=WAL")
        schema = (BASE / "backend/schema.sql").read_text()
        migrate_requests(db, schema)
        db.executescript(schema)
        seed(db)
        metro.install_stations(db)
    yield


app = FastAPI(title="Метро — бюро находок", lifespan=lifespan)
app.mount("/photos", StaticFiles(directory=PHOTOS), name="photos")


class Query(BaseModel):
    description: Text
    lost_on: date | None = None
    lost_until: date | None = None
    station_id: int | None = None
    station_to_id: int | None = None
    photo: str | None = None


class Finding(BaseModel):
    name: Short
    description: Text
    category: Short
    color: str = ""
    station_id: int
    found_on: date
    location: Short = "В вагоне"
    storage: Short = "Демонстрационный пункт выдачи"
    photo: str | None = None


class Message(BaseModel):
    body: Text


class Link(BaseModel):
    item_id: int


class Pin(BaseModel):
    pin: Short


def get_station(db, station_id):
    station = db.execute("SELECT * FROM stations WHERE id=?", (station_id,)).fetchone()
    if station is None:
        raise HTTPException(422, "Выберите станцию из списка.")
    return station


def valid_date(value):
    if not date(2000, 1, 1) <= value <= TODAY():
        raise HTTPException(422, "Выберите прошедшую или сегодняшнюю дату.")


def search_filters(db, data):
    if data.lost_on:
        valid_date(data.lost_on)
    if data.lost_until:
        valid_date(data.lost_until)
        if not data.lost_on or data.lost_until < data.lost_on:
            raise HTTPException(422, "Конец периода должен быть не раньше начала.")
    station = get_station(db, data.station_id) if data.station_id is not None else None
    route_ids = ()
    if data.station_to_id is not None:
        if not station:
            raise HTTPException(422, "Укажите начальную станцию маршрута.")
        get_station(db, data.station_to_id)
        route_ids = metro.route(station["id"], data.station_to_id)
        if not route_ids:
            raise HTTPException(422, "Маршрут между этими станциями не найден.")
    return (data.lost_on.isoformat() if data.lost_on else None, station,
            data.lost_until.isoformat() if data.lost_until else None, route_ids)


def photo_name(value):
    if value and (not value.endswith(".jpg") or len(value) != 36
                  or any(c not in "0123456789abcdef" for c in value[:-4])
                  or not (PHOTOS / value).is_file()):
        raise HTTPException(422, "Загрузите фото ещё раз.")
    return value


def require_operator(request):
    if request.cookies.get("metro_staff") != OPERATOR_TOKEN:
        raise HTTPException(401, "Откройте режим сотрудника.")


def owned_request(db, request_id, owner=None):
    if owner is None:
        row = db.execute("SELECT * FROM requests WHERE id=?", (request_id,)).fetchone()
    else:
        row = db.execute("SELECT * FROM requests WHERE id=? AND owner=?", (request_id, owner)).fetchone()
    if not row:
        raise HTTPException(404, "Заявка не найдена.")
    return row


@app.get("/api/session")
def session(response: Response, metro_session: str | None = Cookie(default=None)):
    if not metro_session:
        response.set_cookie("metro_session", secrets.token_urlsafe(32), httponly=True,
                            samesite="strict", max_age=60 * 60 * 24 * 30)
    return {"ai": ai.available(), "today": TODAY().isoformat()}


@app.get("/api/stations")
def stations():
    with database() as db:
        return [dict(row) for row in db.execute("SELECT * FROM stations ORDER BY line,name")]


@app.get("/api/metro-map")
def metro_map():
    return metro.NETWORK


@app.get("/api/metro-route")
def metro_route(start: int, end: int):
    result = metro.route(start, end)
    if not result or any(ident not in metro.STATION_BY_ID for ident in result):
        raise HTTPException(422, "Маршрут между этими станциями не найден.")
    return [metro.STATION_BY_ID[ident] for ident in result]


@app.post("/api/operator/login")
def operator_login(data: Pin, response: Response):
    if not secrets.compare_digest(data.pin.encode(), OPERATOR_PIN.encode()):
        raise HTTPException(401, "Неверный код сотрудника.")
    response.set_cookie("metro_staff", OPERATOR_TOKEN, httponly=True, samesite="strict")
    return {"ok": True}


@app.post("/api/photo")
def upload_photo(file: UploadFile = File(...)):
    raw = file.file.read(12 * 1024 * 1024 + 1)
    if len(raw) > 12 * 1024 * 1024:
        raise HTTPException(413, "Размер фотографии должен быть не больше 12 МБ.")
    try:
        with Image.open(io.BytesIO(raw)) as image:
            if image.width * image.height > 65_000_000:
                raise ValueError("image dimensions")
            prepared = ImageOps.exif_transpose(image).convert("RGB")
            prepared.thumbnail((1400, 1400))
            buffer = io.BytesIO()
            prepared.save(buffer, "JPEG", quality=87)
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError):
        raise HTTPException(422, "Не удалось открыть изображение. Попробуйте JPEG или PNG.")
    name = secrets.token_hex(16) + ".jpg"
    content = buffer.getvalue()
    (PHOTOS / name).write_bytes(content)
    return {"photo": name, "fields": ai.photo_fields(content), "ai": ai.available()}


@app.post("/api/interpret")
def interpret(data: Message):
    with database() as db:
        known = [f"{row['id']}: {row['name']} ({row['line']})"
                 for row in db.execute("SELECT * FROM stations")]
    prompt = ("Выдели описание потерянной вещи, начальную дату lost_on и конечную дату lost_until "
              "в формате YYYY-MM-DD, начальную станцию station_id и конечную станцию station_to_id. "
              "Конечные поля заполняй только при явно названном диапазоне или маршруте. "
              "Станции с неоднозначным названием оставляй пустыми, если линия не указана. "
              "Не выдумывай дату или станцию. Если данных нет, верни пустую строку. "
              "Сегодня по Москве " + TODAY().isoformat() + ". Справочник: " + ", ".join(known))
    return ai.ask([{"type": "input_text", "text": data.body}],
                  ("description", "lost_on", "lost_until", "station_id", "station_to_id"), prompt) or {}


@app.post("/api/search")
def search(data: Query):
    with database() as db:
        matches = rank(db, data.description, *search_filters(db, data), limit=None)
        return {"matches": matches}


@app.post("/api/reply")
def reply(data: Query):
    with database() as db:
        matches = rank(db, data.description, *search_filters(db, data))
    if not matches:
        return {}
    facts = [{"name": item["name"], "station": item["station"], "found_on": item["found_on"]}
             for item in matches]
    return ai.ask([{"type": "input_text", "text": str(facts)}], ("answer",),
                  "Коротко сообщи по-русски, что есть возможные совпадения. Не утверждай, что вещь "
                  "точно принадлежит пассажиру. Пользуйся только предоставленными данными о находках.") or {}


@app.post("/api/requests")
def create_request(data: Query, metro_session: str | None = Cookie(default=None)):
    if not metro_session:
        raise HTTPException(401, "Обновите страницу и попробуйте снова.")
    with database() as db:
        lost_on, _, lost_until, _ = search_filters(db, data)
        result = db.execute(
            """INSERT INTO requests(owner,description,lost_on,lost_until,station_id,station_to_id,photo)
               VALUES (?,?,?,?,?,?,?)""",
            (metro_session, data.description, lost_on, lost_until, data.station_id, data.station_to_id,
             photo_name(data.photo)),
        )
        return {"id": result.lastrowid}


@app.get("/api/requests")
def my_requests(metro_session: str | None = Cookie(default=None)):
    if metro_session is None:
        return []
    with database() as db:
        return [dict(row) for row in db.execute(
            "SELECT id,description,lost_on,status,item_id FROM requests WHERE owner=? ORDER BY id DESC",
            (metro_session,),
        )]


@app.get("/api/operator/requests")
def all_requests(request: Request):
    require_operator(request)
    with database() as db:
        return [dict(row) for row in db.execute(
            """SELECT r.id, r.description, r.status, r.lost_on, r.item_id,
                      s.name station, s.line FROM requests r LEFT JOIN stations s ON s.id=r.station_id
                      ORDER BY r.id DESC"""
        )]


def request_detail(db, row):
    result = {key: row[key] for key in row.keys() if key != "owner"}
    for key in ("station_id", "station_to_id"):
        if row[key] is not None:
            station = get_station(db, row[key])
            result[key.removesuffix("_id")] = f"{station['name']} · {station['line']}"
    result["messages"] = [dict(message) for message in db.execute(
        "SELECT * FROM messages WHERE request_id=? ORDER BY id", (row["id"],)
    )]
    item = db.execute(ITEM_SELECT + " WHERE i.id=?", (row["item_id"],)).fetchone()
    result["item"] = dict(item) if item else None
    return result


@app.get("/api/requests/{request_id}")
def read_request(request_id: int, request: Request, mode: Literal["passenger", "operator"] = "passenger",
                 metro_session: str | None = Cookie(default=None)):
    if mode == "operator":
        require_operator(request)
    with database() as db:
        row = owned_request(db, request_id, None if mode == "operator" else metro_session or "")
        return request_detail(db, row)


@app.post("/api/requests/{request_id}/messages")
def send_message(request_id: int, data: Message, request: Request,
                 mode: Literal["passenger", "operator"] = "passenger",
                 metro_session: str | None = Cookie(default=None)):
    if mode == "operator":
        require_operator(request)
    with database() as db:
        owned_request(db, request_id, None if mode == "operator" else metro_session or "")
        db.execute("INSERT INTO messages(request_id,sender,body) VALUES (?,?,?)",
                   (request_id, mode, data.body))
        return {"ok": True}


def suggestions(db, item_id):
    rows = db.execute(
        """SELECT id,description,lost_on,lost_until,station_id,station_to_id
           FROM requests WHERE item_id IS NULL ORDER BY id DESC"""
    ).fetchall()
    return [dict(row) for row in rows
            if rank(db, row["description"], *search_filters(db, Query.model_validate(dict(row))),
                    item_id=item_id)]


@app.post("/api/operator/findings")
def add_finding(data: Finding, request: Request):
    require_operator(request)
    valid_date(data.found_on)
    with database() as db:
        get_station(db, data.station_id)
        record = db.execute(
            "INSERT INTO findings(station_id,found_on,location,storage) VALUES (?,?,?,?)",
            (data.station_id, data.found_on.isoformat(), data.location, data.storage),
        )
        item = db.execute(
            "INSERT INTO items(finding_id,name,description,category,color,photo) VALUES (?,?,?,?,?,?)",
            (record.lastrowid, data.name, data.description, data.category, data.color[:80], photo_name(data.photo)),
        )
        return {"item_id": item.lastrowid,
                "suggestions": suggestions(db, item.lastrowid)}


@app.get("/api/operator/findings")
def findings(request: Request):
    require_operator(request)
    with database() as db:
        return [dict(row) for row in db.execute(ITEM_SELECT + " WHERE i.available=1 ORDER BY i.id DESC")]


@app.post("/api/operator/requests/{request_id}/link")
def link_request(request_id: int, data: Link, request: Request):
    require_operator(request)
    with database() as db:
        owned_request(db, request_id)
        if not db.execute("SELECT 1 FROM items WHERE id=? AND available=1", (data.item_id,)).fetchone():
            raise HTTPException(404, "Находка недоступна.")
        db.execute("UPDATE requests SET item_id=?, status=? WHERE id=?",
                   (data.item_id, "Есть возможное совпадение", request_id))
        return {"ok": True}


DIST = BASE / "frontend/dist"
if DIST.exists():
    app.mount("/", StaticFiles(directory=DIST, html=True), name="frontend")
