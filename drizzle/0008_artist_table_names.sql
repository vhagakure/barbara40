WITH mapped(letter, number, artist) AS (
  VALUES ('A', '1', 'Rino Gaetano'),
         ('B', '2', 'Franco 126'),
         ('C', '3', 'Achille Lauro'),
         ('D', '4', 'Gazzelle')
), ranked AS (
  SELECT b.id, m.artist,
         row_number() OVER (
           PARTITION BY m.letter
           ORDER BY CASE WHEN b.id = m.letter THEN 0
                         WHEN upper(trim(b.name)) IN (m.letter, 'TAVOLO ' || m.letter) THEN 1
                         ELSE 2 END,
                    b.rowid
         ) AS priority
  FROM banquet_tables AS b
  JOIN mapped AS m ON b.id = m.letter OR upper(trim(b.name)) IN
    (m.letter, 'TAVOLO ' || m.letter, m.number, 'TAVOLO ' || m.number)
  WHERE b.active = 1
)
UPDATE banquet_tables
SET name = 'Tavolo ' || ranked.artist
FROM ranked
WHERE banquet_tables.id = ranked.id AND ranked.priority = 1;
