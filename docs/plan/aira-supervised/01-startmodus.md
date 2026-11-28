# SpecIt als von Aira überwachter Dienst starten
Epic: Startmodus für den Aira-Supervisor
Umfang: 3

Das Epic hat nur ein Work item: Startmodus, Bereitschaftsmeldung und Lebensdauer gehören in `server.mjs` zusammen.

## Ziel

Aira (Supervisor in `aira web`) kann SpecIt als eigenen Kindprozess starten, erkennt zuverlässig, wann der Workspace-Dienst bereit ist und auf welchem Port, und SpecIt beendet sich nicht von selbst, solange Aira es betreibt.

## Ausgangslage

`server.mjs`: Port fest aus `PORT` (Vorgabe 3000), Host 127.0.0.1; Startmeldung nur als Text („SpecIt: http://…“). Ist keine Browserseite offen und `keepRunning` nicht gesetzt, beendet ein Timer den Server („Seite geschlossen – Server beendet“). Der Workspace-Dienst wird aktiv, wenn `SPECIT_WORKSPACE_CONFIG` auf eine Scope-Datei zeigt (`aira-workspace-http.mjs`, `readWorkspaceConfig`, Modus `integrated`); Stage-Verzeichnis über `SPECIT_WORKSPACE_STAGE_DIR`. Vertrag: `docs/aira-workspace-adr.md`.

## Umfang

1. Neuer Startmodus über Umgebungsvariable `SPECIT_SUPERVISED=1` (nur zusammen mit `SPECIT_WORKSPACE_CONFIG` zulässig, sonst Abbruch mit Exit-Code 2 und Meldung):
   - `PORT=0` erlaubt (freier Port vom Betriebssystem).
   - Nach erfolgreichem `listen` genau eine Zeile auf stdout: `{"specit_ready":1,"port":<port>,"instance_id":"<aus Scope>","adapter_version":1}` (JSON, eine Zeile); sonstige Startausgaben in diesem Modus auf stderr.
   - Kein automatisches Beenden über den Seiten-Timer; Beenden bei SIGTERM/SIGINT sauber (offene Antworten abschließen, Stage-Temp-Dateien aufräumen) und wenn stdin geschlossen wird (Elternprozess weg).
2. Ohne `SPECIT_SUPERVISED` bleibt das Verhalten unverändert (Standalone).
3. README-Abschnitt „Betrieb unter Aira“ mit den drei Umgebungsvariablen.

## Nicht im Umfang

Änderungen am Vertrag oder an den drei Workspace-Routen, neue Operationen, Aira-Code.

## Acceptance

1. Node-Tests: Supervised-Start mit `PORT=0` liefert genau eine gültige Ready-Zeile mit tatsächlichem Port; Aufruf von `capabilities` über diesen Port mit der Capability aus der Scope-Datei antwortet `mode: integrated`.
2. Test: Schließen von stdin bzw. SIGTERM beendet den Prozess innerhalb von 5 s mit Exit-Code 0; kein Beenden über den Seiten-Timer im Supervised-Modus.
3. Test: `SPECIT_SUPERVISED=1` ohne Scope-Datei → Exit-Code 2.
4. `npm test` grün.
