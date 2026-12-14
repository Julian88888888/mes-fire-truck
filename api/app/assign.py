from dataclasses import dataclass

LIMIT_SECONDS = 240 * 60


@dataclass(frozen=True)
class Candidate:
    id: int
    grade: int
    surname: str
    name: str
    load_seconds: int


def choose_assignee(complexity: int, people: list[Candidate]) -> Candidate | None:
    def take(pool: list[Candidate]) -> Candidate:
        return min(pool, key=lambda person: (person.load_seconds, person.surname, person.name))

    def available(grade: int) -> list[Candidate]:
        return [
            person
            for person in people
            if person.grade == grade and person.load_seconds <= LIMIT_SECONDS
        ]

    for grade in range(complexity, 0, -1):
        pool = available(grade)
        if pool:
            return take(pool)
    for grade in range(complexity + 1, 6):
        pool = available(grade)
        if pool:
            return take(pool)
    if not people:
        return None
    return take(people)
