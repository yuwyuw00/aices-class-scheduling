"""
AI-CES v1 — Async MongoDB Atlas Connection & Index Management (Motor).
"""

from __future__ import annotations

import os
from typing import Optional

from dotenv import load_dotenv
from motor.motor_asyncio import AsyncIOMotorClient, AsyncIOMotorDatabase
from pymongo import ASCENDING, IndexModel

load_dotenv()

MONGODB_URI: str = os.getenv("MONGODB_URI", "mongodb://localhost:27017")
MONGODB_DB_NAME: str = os.getenv("MONGODB_DB_NAME", "aices_ccs")


class DatabaseManager:
    """Manages lifecycle of the async Motor MongoDB Atlas client."""

    def __init__(self) -> None:
        self.client: Optional[AsyncIOMotorClient] = None
        self.db: Optional[AsyncIOMotorDatabase] = None

    async def connect(self) -> AsyncIOMotorDatabase:
        if self.client is None:
            self.client = AsyncIOMotorClient(
                MONGODB_URI,
                serverSelectionTimeoutMS=5000,
                maxPoolSize=25,
                minPoolSize=2,
            )
            self.db = self.client[MONGODB_DB_NAME]
            await self.ensure_indexes()
        assert self.db is not None
        return self.db

    async def disconnect(self) -> None:
        if self.client is not None:
            self.client.close()
            self.client = None
            self.db = None

    async def ensure_indexes(self) -> None:
        """Create unique and query-performance indexes across all collections."""
        assert self.db is not None

        await self.db["instructors"].create_indexes(
            [
                IndexModel([("instructor_id", ASCENDING)], unique=True),
                IndexModel([("employment_type", ASCENDING)]),
            ]
        )

        await self.db["subjects"].create_indexes(
            [
                IndexModel([("subject_code", ASCENDING)], unique=True),
                IndexModel([("subject_area", ASCENDING)]),
            ]
        )

        await self.db["rooms"].create_indexes(
            [
                IndexModel([("room_code", ASCENDING)], unique=True),
                IndexModel([("room_type", ASCENDING)]),
            ]
        )

        await self.db["semesters"].create_indexes(
            [
                IndexModel([("semester_id", ASCENDING)], unique=True),
            ]
        )

        await self.db["section_offerings"].create_indexes(
            [
                IndexModel([("offering_id", ASCENDING)], unique=True),
                IndexModel([("semester_id", ASCENDING), ("program", ASCENDING), ("year_level", ASCENDING)]),
                IndexModel([("semester_id", ASCENDING), ("section_code", ASCENDING)]),
            ]
        )

        await self.db["schedule_blocks"].create_indexes(
            [
                IndexModel([("block_id", ASCENDING)], unique=True),
                IndexModel([("semester_id", ASCENDING), ("day_pattern", ASCENDING)]),
                IndexModel([("semester_id", ASCENDING), ("room_code", ASCENDING)]),
                IndexModel([("semester_id", ASCENDING), ("instructor_id", ASCENDING)]),
            ]
        )

        await self.db["schedule_trash"].create_indexes(
            [
                IndexModel([("trash_id", ASCENDING)], unique=True),
                IndexModel([("semester_id", ASCENDING)]),
                IndexModel([("expires_at", ASCENDING)], expireAfterSeconds=0),
            ]
        )

        await self.db["users"].create_indexes(
            [
                IndexModel([("user_id", ASCENDING)], unique=True),
                IndexModel([("username", ASCENDING)], unique=True),
                IndexModel([("email", ASCENDING)], unique=True),
                IndexModel([("role", ASCENDING)]),
            ]
        )

    def get_db(self) -> AsyncIOMotorDatabase:
        if self.db is None:
            raise RuntimeError("Database has not been initialized. Call connect() first.")
        return self.db


db_manager = DatabaseManager()


def serialize_doc(doc: dict) -> dict:
    """Convert MongoDB document `_id` ObjectId into string `id` for JSON responses."""
    out = dict(doc)
    if "_id" in out:
        out["id"] = str(out.pop("_id"))
    return out
