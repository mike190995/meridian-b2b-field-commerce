# Meridian — Offline-First B2B Wholesale & Field Custody Platform

[![Capacitor](https://img.shields.io/badge/Mobile-Capacitor_Android_SDK_36-119EFF?style=flat-square&logo=capacitor)](https://capacitorjs.com)
[![React](https://img.shields.io/badge/Frontend-React_19_/_TypeScript-61DAFB?style=flat-square&logo=react)](https://react.dev)
[![Google Cloud Firestore](https://img.shields.io/badge/Persistence-Cloud_Firestore-FFCA28?style=flat-square&logo=firebase)](https://cloud.google.com/firestore)
[![Gemini Vision](https://img.shields.io/badge/AI-Gemini_Multimodal_Vision-4285F4?style=flat-square&logo=google)](https://ai.google.dev)
[![Tailwind CSS](https://img.shields.io/badge/Styles-Tailwind_CSS_v4-38B2AC?style=flat-square&logo=tailwind-css)](https://tailwindcss.com)

**Meridian** is a multi-tenant, offline-first mobile application (**React 19 + Capacitor Android targeting SDK 36**) engineered for B2B wholesale distributors and field sales representatives operating across emerging markets in the Caribbean (`TTD`, `USD`, `GYD`, `XCD`).

---

### The Field Engineering Problem

Wholesale distribution in emerging markets faces unique operational challenges:
1. **Unreliable Field Connectivity:** Sales reps operating inside concrete warehouses, rural retail corridors, or remote islands regularly lose mobile network coverage. Applications relying on active internet connections stall sales operations and create duplicate orders.
2. **The Cloud Firestore 1 MiB Document Ceiling:** Cloud Firestore enforces a strict 1,048,576-byte hard limit per document. Storing Base64 product imagery or uncompressed receipt scans inside catalog state crashes synchronization silently once catalog size grows.
3. **High-Friction Purchase Invoice Intake:** Warehouse teams manually keying in complex, multi-line paper supplier delivery receipts introduce inventory discrepancies and delay stock availability.

---

### Architectural Solution & Data Flow

```mermaid
flowchart TD
    subgraph MobileDevice ["Mobile Field Device (Capacitor Android SDK 36)"]
        UI["React 19 B2B POS & Field Custody UI"]
        Outbox["Local IndexedDB Outbox Queue<br/>(Transactions, Quotes, Custody Signatures)"]
        CanvasCompressor["Client-Side HTML5 Canvas<br/>(Sequential WebP Rasterizer <= 1024px)"]
        PDFExtract["Client PDF.js Dynamic Import<br/>(Vector-to-WebP Rasterization)"]
    end

    subgraph BackendSync ["Backend & Storage Layer (Cloud Run / Node.js)"]
        SyncEngine["Optimistic Offline Reconciler & Conflict Resolver"]
        GCSMedia["Google Cloud Storage Bucket<br/>(Binary WebP Storage)"]
        Firestore["Cloud Firestore Multi-Tenant Store<br/>(State JSON & Metadata References)"]
        GeminiOCR["Gemini Vision Multimodal Pipeline<br/>(Invoice OCR & SKU Photo Matching)"]
    end

    UI --> Outbox
    Outbox -->|"Online Transition (Backoff Sync)"| SyncEngine
    SyncEngine --> Firestore

    UI --> CanvasCompressor
    CanvasCompressor -->|"Direct Binary Upload"| GCSMedia
    GCSMedia -.->|"Short CDN URL Ref"| Firestore

    UI --> PDFExtract
    PDFExtract -->|"Lightweight WebP Page Stream"| GeminiOCR
    GeminiOCR -->|"Extracted Line Items (JSON)"| UI
```

---

### Key Technical Innovations

#### 1. Bypassing Firestore's 1 MiB Ceiling via Client-Side Canvas Compression
To ensure catalog state never breaches Firestore's document limit:
- Product photos captured via camera are sequentially compressed on-device using an HTML5 `<canvas>` (`<= 1024px`, WebP quality `0.82`, memory zeroed after each frame to prevent mobile WebView crashes).
- Binary WebP payloads are uploaded directly to **Google Cloud Storage** (`gs://media-bucket/products/<sku>.webp`).
- Firestore only stores the short CDN URL reference, maintaining tiny document payloads regardless of catalog size.

#### 2. Client-Side PDF-to-WebP Rasterization for Multimodal AI Intake
Scanning 10-page supplier invoices over mobile 4G is bandwidth-prohibitive. Meridian dynamically imports `pdfjs-dist` on demand:
- Renders each receipt page on-device into a lightweight `<= 1280px` WebP thumbnail (`~90 KB/page`).
- Cuts mobile data consumption by over 90% compared to raw multi-megabyte PDF uploads.
- Feeds the compressed image frames directly into **Gemini Flash Vision** (`gemini-1.5-flash`), extracting line items, quantities, wholesale unit costs, and VAT rates into verified purchase receipts.

#### 3. True Offline-First Field Custody & Tender Isolation
- Sales reps can generate tax receipts, submit warehouse quotes, and record field hand-stock deliveries completely disconnected from the internet.
- Strict tender isolation distinguishes immediate cash/card sales from `Account Terms` requiring Admin credit approvals, with automatic credit limit verification upon cloud reconnection.

---

### Project Structure

```
├── android/               # Capacitor 8 Android native wrapper (SDK 36)
├── public/                # Static assets & web app manifest
├── scripts/               # Image optimization & verification harnesses
├── server/                # Node.js API middleware & Firestore persistence
│   ├── api-middleware.mjs # REST API controllers & auth validation
│   ├── firestore-store.mjs# Firestore document sync & hydration
│   └── prod-server.mjs    # Production HTTP server
├── src/                   # React 19 Frontend application
│   ├── components/        # B2B POS, catalog, modal & receipt components
│   ├── config/            # API endpoints & mobile host detection
│   ├── lib/               # Media URL resolution & IndexedDB outbox
│   └── types/             # Domain TypeScript interfaces
├── tests/                 # Domain, RBAC, and intake unit test suites
└── capacitor.config.ts    # Capacitor native configuration
```

---

### Local Development

```bash
# 1. Install dependencies
npm install

# 2. Start Vite development server
npm run dev

# 3. Run Android sync
npm run cap:sync:debug
```

---

<div align="center">
  <sub>Engineered for resilient field commerce, edge performance, and practical AI economics.</sub>
</div>
