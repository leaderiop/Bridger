| call | am | viaShared | viaHost | rules | self | heard | emitted | started | forked | who |
|---|---|---|---|---|---|---|---|---|---|---|
| app  → acme.use(Local) | acme | acme | acme | rule of acme | acme | default | default | acme | acme | application |
| app  → acme.use(Shared) | acme | acme | default | rule of acme | default | default | default | default | acme | application |
| app  → host.use(Shared) | default | default | default | none | default | default | default | default | default | application |
| app  → acme.use(→ host.use(Shared)) | default | default | default | none | default | default | default | default | default | application |
| app  → acme.lease(Local) | default | default | acme | none | acme | default | default | acme | default | application |
| def  → acme.use(Local) | default | default | default | none | acme | default | default | acme | default | default:web |
| def  → acme.use(Shared) | default | default | default | none | default | default | default | default | default | default:web |
| def  → own host.use(Shared) | default | default | default | none | default | default | default | default | default | default:web |
| def  → required Shared | default | default | default | none | default | default | default | default | default | default:web |
| def  → acme.use(→ own host.use(Shared)) | default | default | default | none | default | default | default | default | default | default:web |
| def  → acme.lease(Local) | default | default | default | none | acme | default | default | acme | default | default:web |
| def  → after acme.use, am | default |  |  |  |  |  |  |  |  |  |
| glob → acme.use(Local) | globex | globex | globex | rule of globex | acme | default | default | acme | globex | globex:web |
| glob → acme.use(Shared) | globex | globex | globex | rule of globex | default | default | default | default | globex | globex:web |
| glob → own host.use(Shared) | globex | globex | globex | rule of globex | default | default | default | default | globex | globex:web |
| glob → required Shared | globex | globex | globex | rule of globex | default | default | default | default | globex | globex:web |
| glob → acme.use(→ own host.use(Shared)) | globex | globex | globex | rule of globex | default | default | default | default | globex | globex:web |
| glob → acme.lease(Local) | globex | globex | globex | rule of globex | acme | default | default | acme | globex | globex:web |
| glob → after acme.use, am | globex |  |  |  |  |  |  |  |  |  |
