from datetime import datetime
from zoneinfo import ZoneInfo

STATIONS = [
    (1, "Арбатская", "Арбатско-Покровская"),
    (2, "Смоленская", "Арбатско-Покровская"),
    (3, "Киевская", "Арбатско-Покровская"),
    (4, "Площадь Революции", "Арбатско-Покровская"),
    (5, "Комсомольская", "Сокольническая"),
    (6, "Красные Ворота", "Сокольническая"),
    (7, "Чистые пруды", "Сокольническая"),
    (8, "Охотный Ряд", "Сокольническая"),
    (9, "Арбатская", "Филёвская"),
    (10, "Смоленская", "Филёвская"),
    (11, "Александровский сад", "Филёвская"),
]

ITEMS = [
    (1, "Рюкзак", "Чёрный рюкзак с белой надписью", "рюкзак", "чёрный"),
    (1, "Рюкзак", "Чёрный рюкзак с красной надписью", "рюкзак", "чёрный"),
    (2, "Рюкзак", "Тёмный рюкзак со светлым логотипом", "рюкзак", "тёмный"),
    (4, "Зонт", "Чёрный складной зонт с круглой ручкой", "зонт", "чёрный"),
    (4, "Зонт", "Чёрный зонт с пластиковой ручкой", "зонт", "чёрный"),
    (5, "Шарф", "Серый шерстяной шарф в клетку", "шарф", "серый"),
    (6, "Кошелёк", "Красный кожаный кошелёк с молнией", "кошелёк", "красный"),
    (7, "Наушники", "Белые беспроводные наушники в футляре", "наушники", "белый"),
    (9, "Ключи", "Связка из трёх ключей с зелёным брелоком", "ключи", "зелёный"),
    (10, "Сумка", "Синяя спортивная сумка с длинным ремнём", "сумка", "синий"),
]


def seed(db):
    if db.execute("SELECT 1 FROM stations LIMIT 1").fetchone():
        return
    db.executemany("INSERT INTO stations VALUES (?, ?, ?)", STATIONS)
    today = datetime.now(ZoneInfo("Europe/Moscow")).date().isoformat()
    storage = "Демонстрационный пункт выдачи"
    for station, name, description, category, color in ITEMS:
        finding = db.execute(
            "INSERT INTO findings(station_id,found_on,location,storage) VALUES (?,?,?,?)",
            (station, today, "В вагоне", storage),
        ).lastrowid
        item = db.execute(
            "INSERT INTO items(finding_id,name,description,category,color) VALUES (?,?,?,?,?)",
            (finding, name, description, category, color),
        ).lastrowid
        if description.startswith("Тёмный рюкзак"):
            db.execute(
                "INSERT INTO items(finding_id,parent_id,name,description,category,color) VALUES (?,?,?,?,?,?)",
                (finding, item, "Перчатки", "Серые вязаные перчатки", "перчатки", "серый"),
            )
