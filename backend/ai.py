import base64
import json
import os

import httpx

FIELDS = ("name", "category", "color", "description")


def available():
    return bool(os.getenv("OPENAI_API_KEY", "").strip())


def ask(content, fields, instruction):
    if not available():
        return None
    payload = {
        "model": os.getenv("OPENAI_MODEL", "gpt-6.1-terra"),
        "instructions": instruction,
        "input": [{"role": "user", "content": content}],
        "text": {"format": {"type": "json_schema", "name": "item_fields", "strict": True,
                            "schema": {"type": "object", "additionalProperties": False,
                                       "properties": {field: {"type": "string"} for field in fields},
                                       "required": list(fields)}}},
        "max_output_tokens": 500,
        "reasoning": {"effort": "none"},
        "store": False,
    }
    try:
        response = httpx.post(
            "https://api.openai.com/v1/responses",
            headers={"Authorization": f"Bearer {os.environ['OPENAI_API_KEY']}"},
            json=payload, timeout=24,
        )
        response.raise_for_status()
        for item in response.json().get("output", []):
            for part in item.get("content", []):
                if part.get("type") == "output_text":
                    result = json.loads(part["text"])
                    return {key: result[key].strip() for key in fields}
    except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError):
        pass
    return None


def photo_fields(image):
    data = base64.b64encode(image).decode("ascii")
    return ask(
        [{"type": "input_image", "image_url": f"data:image/jpeg;base64,{data}"},
         {"type": "input_text", "text": "Опиши основной предмет на фото по-русски."}],
        FIELDS,
        "Опиши только заметные свойства предмета. category: тип в нижнем регистре, например рюкзак, "
        "зонт, перчатки. color: основной цвет. name: короткое название. description: цвет, материал "
        "и заметные приметы, только если видны. Не угадывай бренд или содержимое. Пустые поля допустимы.",
    )
