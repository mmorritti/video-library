# Video Library 2.0
PWA privata, Vercel Functions e Neon PostgreSQL. Nessun video viene salvato nel DB.

1. Crea un progetto Neon e copia la connection string PostgreSQL.
2. Estrai lo ZIP, carica i file in un repository GitHub e importalo su Vercel (Framework Other, nessun build command, output directory predefinita).
3. In Settings > Environment Variables imposta DATABASE_URL (connection string Neon), APP_PASSWORD (password lunga e unica), SESSION_SECRET (stringa casuale indipendente di almeno 32 caratteri). Non inserirle nel repository. Esegui Deploy/Redeploy.
4. Apri il sito HTTPS e accedi. La tabella viene creata automaticamente al primo accesso alla libreria. Esporta il backup JSON dalla versione precedente e importalo nella nuova.

Import TXT/ZIP WhatsApp o JSON, ricerca e ordinamento server-side, 20 risultati per pagina, categorie, preferiti, modifica iframe e player. Le immagini YouTube sono ricavate dall'URL; per altri siti puoi inserire un URL immagine manualmente. Gli iframe senza immagine mostrano un segnaposto e vengono caricati solo al Play. Alcuni siti vietano l'embed. L'app shell è disponibile offline, la libreria richiede internet. La password protegge una singola libreria condivisa; non è un sistema multiutente. Non è previsto rate limiting applicativo: usa una password robusta e, se disponibile, protezione/rate limiting Vercel. Il logout elimina il cookie sul dispositivo, non revoca altre sessioni. I costi dipendono dai limiti dei piani scelti.
