# Ruru Chess als MCP-Server

Ein MCP-Client startet Ruru als Unterprozess und kommuniziert über **stdio**. Jeder Start öffnet ein eigenes Brett mit einer Beispielpartie und einem temporären Profil. Das geöffnete Brett ist die Sitzung, auf die sich die Befehle beziehen. Das Profil enthält die Datenbanken dieser Sitzung. Beim Schließen der Standardeingabe beendet Ruru Brett und Server. Der Starter löscht das Profil dabei nicht ausdrücklich.

## Start aus dem Repository

Voraussetzungen für den hier geprüften macOS-Start sind Node.js ab 24.11, npm und Google Chrome unter dem üblichen macOS-Installationspfad. Für Engineanalyse wird außerdem eine lokal verfügbare UCI-Engine benötigt. Im Wurzelverzeichnis ausführen:

```sh
npm ci
npm ci --prefix mcp
npm run build
```

Als Client-Befehl den absoluten Pfad zu Node verwenden, als erstes Argument den absoluten Pfad zu `mcp/private-stdio.mjs`. Das optionale zweite Argument `--headless` blendet das Brett aus. Beispiel für Clients mit einer JSON-Konfiguration:

```json
{"mcpServers":{"ruru":{"command":"/absoluter/pfad/zu/node","args":["/absoluter/pfad/zum/repo/mcp/private-stdio.mjs"]}}}
```

Der Client sendet `initialize`, danach `notifications/initialized`, und liest die aktuellen Eingabeschemas mit `tools/list`. Werkzeugaufrufe laufen über `tools/call`. Zuerst mit `list_sessions` die Sitzungs-ID bestimmen. Bei mehreren Fenstern die gewünschte `sessionId` ausdrücklich angeben. Beispiel für einen Aufruf an der Anfangsstellung:

```json
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"valid_moves","arguments":{"square":"e2"}}}
```

Die meisten Werkzeuge liefern JSON als Text in `result.content`. Bei einem Werkzeugfehler zuerst `result.isError` prüfen. Diagramme liefern Bildinhalt mit dem MIME-Typ `image/png`.

## Analyse und Kommentare

Mit `get_position` die Stellung und den gewünschten `pathKey` lesen. Mit `set_mode` auf `annotation` wechseln. Den vorhandenen Kommentar lesen, bevor `set_comment` seinen Inhalt ersetzt. Zum Analysieren die Engine mit `list_engines` auswählen, den Analysestatus mit `list_kibitzers` prüfen und mit `start_kibitzer` starten. Mit `get_analysis` die Bewertung abfragen und die Analyse mit `stop_kibitzer` beenden. `save_game` schreibt die Partie in die Sitzungsdatenbank.

## Funktionsumfang und Kompatibilität

Der Server bietet die 58 Werkzeugnamen der geprüften ChessRoller-Version. Für Datenbanksuchen ist der Bibliotheksmodus erforderlich. Dateizugriffe und schreibende Datenbankoperationen sind auf das isolierte Profil begrenzt. Laufende Partien, Übungen und Dialoge können Operationen sperren. Der Standardstarter verwendet simulierte Synchronisierungsanbieter. Die vorausgegangenen Online-Tests umfassten je eine öffentliche Lichess- und Chess.com-Partie.

Die Suchfilter unterstützen Metadaten, einzelne Stellungs-, Material- und Zugbedingungen. Verschachtelte taktische Kombinationen, die genaue Bedeutung einzelner Materialoptionen und das Verhalten bei Aliasnamen sind weiterhin offene Vergleichspunkte. Engine-Remis und Aufgabe beruhen auf einer konservativen Heuristik. Für diese Bereiche und für sämtliche Fehlerfälle ist die Verhaltensgleichheit mit ChessRoller nicht belegt.

## Werkzeuge

In der Spalte Eingaben kennzeichnet ein Stern ein Pflichtfeld. Sitzungsspezifische Werkzeuge akzeptieren zusätzlich `sessionId`. Gültige Werte, Typen und die Struktur verschachtelter Optionen liefert `tools/list`.

| Befehl | Eingaben | Wirkung |
|---|---|---|
| `accept_draw` | – | Ein vorliegendes Remisangebot annehmen. |
| `add_kibitzer` | `engineKey`★ | Eine Analyseengine hinzufügen. |
| `copy_games` | `dbId`★, `uris`★ | Ausgewählte Partien in die Zieldatenbank kopieren. |
| `create_database` | `path`★, `title`★ | Eine Datenbank in einem neuen oder leeren Profilordner anlegen. |
| `delete_node` | `pathKey`★ | Einen Knoten aus dem Variantenbaum entfernen. |
| `demote_variation` | `pathKey`★ | Eine Variante niedriger einstufen. |
| `get_analysis` | – | Analyseergebnis für die aktuelle Stellung abfragen. |
| `get_database_info` | `dbId` | Metadaten einer Datenbank lesen. |
| `get_filter` | – | Den aktuellen exportierbaren Filter lesen. |
| `get_games` | `offset`, `limit` | Eine Seite der aktuell gefilterten Partien lesen. |
| `get_position` | `allMoves`, `includePgn`, `includeVariations` | Stellung, Partieinformationen und optional Varianten oder PGN lesen. |
| `go_to_end` | – | Ans Ende der Linie springen. |
| `go_to_move` | `pathKey`★ | Einen Knoten über seinen Pfad auswählen. |
| `go_to_start` | – | Zur Anfangsstellung springen. |
| `import_file` | `uri`★, `dbId`, `newDatabase` | Einen asynchronen Import starten. Fortschritt und Ergebnis über list_sessions prüfen. |
| `list_databases` | – | Datenbanken des Sitzungsprofils auflisten. |
| `list_engines` | `includeOptions` | Verfügbare Engines und optional UCI-Optionen auflisten. |
| `list_kibitzers` | – | Analyseengines und ihren Status lesen. |
| `list_opening_books` | – | Verfügbare Eröffnungsbücher auflisten. |
| `list_sessions` | – | Die verfügbaren Brettfenster, Modi und Importzustände abfragen. |
| `list_sync_sources` | – | Konfigurierte Partiequellen und Importstatus abfragen. |
| `make_move` | `san`, `from`, `to`, `promotion`, `variationMode` | Zug per SAN oder Feldpaar ausführen. |
| `new_game` | – | Eine neue Partie im Fenster beginnen. |
| `next_move` | – | Zum nächsten Halbzug wechseln. |
| `offer_draw` | – | Ein Remis anbieten. |
| `open_game` | `uri`★, `reveal` | Eine Partie aus einer Datenbank-URI oder lokalen PGN-Datei öffnen. |
| `play_moves` | `moves`★, `mode` | Eine Zugfolge zur Spielsteuerung übergeben. |
| `previous_move` | – | Zum vorherigen Halbzug wechseln. |
| `promote_variation` | `pathKey`★ | Eine Variante höher einstufen. |
| `remove_kibitzer` | `engineKey`★ | Eine Analyseengine entfernen. |
| `render_diagram_svg` | `fen`★, `flip` | Das Brett als PNG-Bild zurückgeben. |
| `reset_kibitzer_options` | `engineKey` | Optionen einer Analyseengine zurücksetzen. |
| `reset_kibitzers` | – | Die Zusammenstellung der Analyseengines zurücksetzen. |
| `resign` | – | Für die manuelle Seite aufgeben. |
| `restart_engine` | `side`★, `engineKey` | Eine Spiel- oder Analyseengine neu starten. |
| `save_game` | `dbId` | Die bearbeitete Partie speichern. |
| `save_kibitzer_options_as_default` | `engineKey` | Analyseoptionen als Vorgabe speichern. |
| `search_games` | `player`, `color`, `opponent`, `event`, `site`, `dateFrom`, `dateTo`, `eco`, `result`, `minElo`, `maxElo`, `playerMinElo`, `playerMaxElo`, `opponentMinElo`, `opponentMaxElo`, `fen`, `moves`, `sort`, `sortDirection`, `filterSet`, `savedFilter`, `limit` | Partien suchen und den Sitzungsfilter ersetzen. |
| `search_players` | `prefix`★, `limit`, `side` | Passende Spielernamen im Datenbankkontext suchen. |
| `search_tournaments` | `query`★, `limit` | Passende Veranstaltungen suchen. |
| `set_comment` | `pathKey`★, `comment`★ | Den Kommentar am angegebenen Partieknoten ersetzen. |
| `set_fen` | `fen`★ | Die Brettstellung aus FEN laden. |
| `set_kibitzer_enabled` | `engineKey`★, `enabled`★ | Eine Analyseengine aktivieren oder deaktivieren. |
| `set_kibitzer_options` | `side`, `engineKey`, `params`★ | UCI-Optionen der Analyseengine einstellen. |
| `set_kibitzer_role` | `engineKey`★, `role`★ | Die primäre Analyseengine bestimmen. |
| `set_mode` | `mode`★ | Bibliotheks-, Kommentar- oder Spielmodus auswählen. |
| `set_nags` | `pathKey`★, `nags`★ | Die numerischen Kommentarsymbole eines Knotens setzen. |
| `set_search_moves` | `moves`★ | Die Enginesuche auf bestimmte Züge begrenzen. |
| `setup_game` | `white`★, `black`★, `timeSeconds`, `incrementSeconds`, `whiteTimeSeconds`, `whiteIncrementSeconds`, `blackTimeSeconds`, `blackIncrementSeconds`, `moveTimeSeconds`, `variant`, `startPosition`, `startMoves`, `randomColor` | Spieler, Engines und Bedenkzeiten konfigurieren. |
| `start_game` | – | Die konfigurierte Partie starten oder fortsetzen. |
| `start_kibitzer` | – | Analyse der aktuellen Stellung starten. |
| `stop_game` | – | Die laufende Partie pausieren. |
| `stop_kibitzer` | – | Laufende Analyse beenden. |
| `switch_database` | `dbId`★ | Den Datenbankkontext der MCP-Sitzung wechseln. |
| `sync_source` | `key`★ | Die Synchronisierung einer konfigurierten Quelle anstoßen. |
| `update_player` | `side`★, `engine`, `params` | Die Konfiguration einer Spielseite ändern. |
| `valid_moves` | `square`★ | Die legalen Züge einer Figur abfragen. |
| `validate_fen` | `fen`★ | Die FEN-Syntax prüfen. Ein positives Ergebnis bestätigt keine legale Partiehistorie. |
