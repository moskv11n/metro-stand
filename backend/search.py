import re
from datetime import date, timedelta

CATEGORY_WORDS = {
    "рюкзак": ("рюкзак",), "зонт": ("зонт",), "сумка": ("сумк", "сумоч"),
    "перчатки": ("перчат",), "шарф": ("шарф",),
    "кошелек": ("кошел", "портмон"), "наушники": ("науш",),
    "ключи": ("ключ",), "телефон": ("телефон", "смартфон"),
    "бутылка": ("бутыл",), "книга": ("книг",), "одежда": ("толстов", "куртк", "кофт"),
    "стакан": ("стакан", "термостакан", "кружк", "чашк"),
}
COLOR_WORDS = {
    "черный": ("черн",), "темный": ("темн",), "белый": ("бел",), "светлый": ("светл",),
    "красный": ("красн",), "серый": ("сер",), "синий": ("син", "голуб"),
    "зеленый": ("зелен",), "желтый": ("желт",), "розовый": ("розов",),
}
FEATURE_WORDS = {
    "нашивка": ("нашив", "патч"), "кот": ("кот", "кошк", "котен"),
    "логотип": ("логотип", "надпис", "эмблем"), "дерево": ("дерев",),
    "пластик": ("пластик", "пластмас"), "ручка": ("ручк",),
}
WORDS = CATEGORY_WORDS | COLOR_WORDS | FEATURE_WORDS
CATEGORIES = set(CATEGORY_WORDS)
COLORS = set(COLOR_WORDS)
STOP = {"потерял", "потеряла", "забыл", "забыла", "оставил", "оставила", "метро", "вчера", "сегодня",
        "пожалуйста", "ищу", "мне", "нашли", "моя", "мой", "мое", "похожий", "вещь", "внутри", "рядом", "станция", "станции", "вагон", "вагоне"}


INFLECTIONS = re.compile(r"(?:иями|ями|ами|ого|ему|ому|ыми|ими|ую|юю|ая|яя|ое|ее|ые|ие|ой|ей|ом|ем|ам|ям|ах|ях|ов|ев|[аяуюыеоиь])$")


def words(text):
    return [word for word in re.findall(r"[а-яa-z0-9-]+", text.lower().replace("ё", "е"))
            if len(word) > 2 and word not in STOP and not word.isdecimal()]


def normalize(word):
    for key, stems in WORDS.items():
        if word.startswith(stems):
            return key
    stem = INFLECTIONS.sub("", word)
    return stem if len(stem) >= 3 else word


def tokenize(text):
    return {normalize(word) for word in words(text)}


def main_colors(text):
    main_description = re.split(r"\b(?:с|со|внутри)\b", text.lower(), maxsplit=1)[0]
    return tokenize(main_description) & COLORS


def compare(query, colors, item):
    observed = tokenize(f"{item['description']} {item['category']} {item['name']}")
    categories = query & CATEGORIES
    item_categories = tokenize(item["category"]) & CATEGORIES
    if not item_categories:
        item_categories = tokenize(item["name"]) & CATEGORIES
    category_match = bool(categories & item_categories)
    features = (query & observed) - COLORS - CATEGORIES
    if categories and not category_match:
        return None
    if not category_match and not features:
        return None

    item_colors = tokenize(item["color"]) & COLORS
    if not item_colors:
        item_colors = main_colors(item["name"])
    related = ({"черный", "темный"}, {"белый", "светлый"})
    color_compatible = bool(colors & item_colors) or any(
        colors & group and item_colors & group for group in related
    )
    if colors and item_colors and not color_compatible:
        return None

    score = 5 * category_match + 3 * len(features)
    score += 2 if colors & item_colors else int(color_compatible)
    if ("дерево" in query and "пластик" in observed) or ("пластик" in query and "дерево" in observed):
        score -= 3
    return score if score >= 2 else None


ITEM_SELECT = """
SELECT i.*, f.found_on, f.station_id, f.location, f.storage,
       s.name AS station, s.line, parent.name AS parent_name
FROM items i JOIN findings f ON i.finding_id=f.id
JOIN stations s ON f.station_id=s.id LEFT JOIN items parent ON i.parent_id=parent.id
"""


def rank(db, description, lost_on=None, station=None, lost_until=None, route_ids=(), *, item_id=None, limit=8):
    clauses = ["i.available=1"]
    parameters = []
    if item_id is not None:
        clauses.append("i.id=?")
        parameters.append(item_id)
    if lost_on:
        end = lost_until or (date.fromisoformat(lost_on) + timedelta(days=1)).isoformat()
        clauses.append("f.found_on BETWEEN ? AND ?")
        parameters.extend((lost_on, end))
    if route_ids:
        clauses.append("f.station_id IN (" + ",".join("?" for _ in route_ids) + ")")
        parameters.extend(route_ids)
    elif station:
        clauses.append("s.line=?")
        parameters.append(station["line"])
    rows = db.execute(ITEM_SELECT + " WHERE " + " AND ".join(clauses), parameters)
    query = tokenize(description)
    colors = main_colors(description)
    ranked = []
    for row in rows:
        score = compare(query, colors, row)
        if score is not None:
            score += 2 * bool(station and row["station_id"] == station["id"]) + (row["found_on"] == lost_on)
            ranked.append((score, dict(row)))
    ranked.sort(key=lambda result: (-result[0], result[1]["id"]))
    return [item for score, item in ranked[:limit]]
