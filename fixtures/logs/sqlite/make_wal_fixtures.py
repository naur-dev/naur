"""Builds the WAL fixtures for naur's SQLite reader (packages/attribution/src/logs/sqlite.ts).

Real SQLite (Python's sqlite3) writes each database in WAL mode and the files are copied while
the connection is still open, so the newest rows exist only in the -wal file, as when an agent
is running. Run from the repository root:  python fixtures/logs/sqlite/make_wal_fixtures.py
"""
import os
import shutil
import sqlite3

HERE = os.path.dirname(os.path.abspath(__file__))


def build(name, setup):
    src = os.path.join(HERE, name + '-src.db')
    for suffix in ('', '-wal', '-shm'):
        for path in (src + suffix, os.path.join(HERE, name + '.db' + suffix)):
            if os.path.exists(path):
                os.remove(path)
    con = sqlite3.connect(src, isolation_level=None)
    setup(con)
    shutil.copy(src, os.path.join(HERE, name + '.db'))
    shutil.copy(src + '-wal', os.path.join(HERE, name + '.db-wal'))
    con.close()
    for suffix in ('', '-wal', '-shm'):
        if os.path.exists(src + suffix):
            os.remove(src + suffix)


def basic(con):
    # One row in the main file, two committed rows only in the WAL.
    con.execute('pragma journal_mode=wal')
    con.execute('pragma wal_autocheckpoint=0')
    con.execute('create table item(id integer primary key, text text)')
    con.execute("insert into item(text) values ('in the main file')")
    con.execute('pragma wal_checkpoint(truncate)')
    con.execute("insert into item(text) values ('only in the wal, committed')")
    con.execute("insert into item(text) values ('also in the wal, committed')")


def shrink(con):
    # A later commit makes the database smaller (VACUUM): pages past the new size must go.
    con.execute('pragma auto_vacuum=full')
    con.execute('pragma journal_mode=wal')
    con.execute('pragma wal_autocheckpoint=0')
    con.execute('create table item(id integer primary key, text text)')
    con.execute("insert into item(text) values ('kept')")
    con.execute('pragma wal_checkpoint(truncate)')
    con.execute('insert into item(text) select hex(randomblob(500)) from (select 1 union all select 2) a, '
                '(select 1 union all select 2 union all select 3 union all select 4 union all select 5) b, '
                '(select 1 union all select 2 union all select 3 union all select 4 union all select 5 '
                'union all select 6 union all select 7 union all select 8 union all select 9 union all select 10) c, '
                '(select 1 union all select 2 union all select 3 union all select 4 union all select 5 '
                'union all select 6) d')
    con.execute("delete from item where text != 'kept'")
    con.execute("insert into item(text) values ('added after the shrink')")


def large_pages(con):
    # The largest page size (65536 bytes).
    con.execute('pragma page_size=65536')
    con.execute('pragma journal_mode=wal')
    con.execute('pragma wal_autocheckpoint=0')
    con.execute('create table item(id integer primary key, text text)')
    con.execute("insert into item(text) values ('64k page, main file')")
    con.execute('pragma wal_checkpoint(truncate)')
    con.execute("insert into item(text) values ('64k page, only in the wal')")


build('wal', basic)
build('wal-shrink', shrink)
build('wal-64k', large_pages)
print(sorted((f, os.path.getsize(os.path.join(HERE, f))) for f in os.listdir(HERE) if '.db' in f))
