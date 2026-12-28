from fastapi import HTTPException


def normalize_phone(value: str) -> str:
    if not value.strip():
        return ""
    digits = "".join(ch for ch in value if ch.isdigit())
    if digits.startswith("380"):
        national = digits[3:]
    elif digits.startswith("0"):
        national = digits[1:]
    else:
        national = digits
    if len(national) != 9:
        raise HTTPException(status_code=422, detail="Вкажіть телефон у форматі +380.")
    return "+380" + national
