import re

from fastapi import HTTPException

_CODE = re.compile(r"^[A-Z0-9]{6,9}$")


def next_employee_code(existing: list[str]) -> str:
    highest = 0
    for code in existing:
        if code.isdigit():
            highest = max(highest, int(code))
    number = highest + 1
    if number > 999_999_999:
        raise HTTPException(status_code=409, detail="Такий код уже є.")
    if number <= 999_999:
        return f"{number:06d}"
    return str(number)


def normalize_employee_code(value: str) -> str:
    code = value.strip().upper()
    if _CODE.fullmatch(code) is None:
        raise HTTPException(
            status_code=422,
            detail="Вкажіть код із 6–9 латинських літер і цифр.",
        )
    return code
