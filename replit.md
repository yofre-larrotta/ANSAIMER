# Alzheimer Care Panel

## Overview

Alzheimer Care Panel is a parental control system designed to monitor and manage Android devices remotely. The system consists of three main components working together:

1. **Web Panel (React/TypeScript)** - A modern web dashboard for real-time device monitoring and app control
2. **Node.js WebSocket Server (Express)** - Backend intermediary managing bidirectional communication
3. **Android Application (Kotlin)** - Client agent running on monitored devices

The application enables parents to view installed applications, control app visibility, manage notification permissions, and track device activity in real-time through WebSocket connections.

## User Preferences

Preferred communication style: Simple, everyday language.

## System Architecture

### Frontend Architecture

**Technology Stack:**
- **Framework:** React 18 with TypeScript and Vite for fast development and optimized builds
- **UI Library:** Shadcn/ui components built on Radix UI primitives
- **Styling:** Tailwind CSS with custom theme configuration (New York style)
- **State Management:** TanStack Query (React Query) for server state and data fetching
- **Routing:** Wouter for lightweight client-side routing
- **Real-time Communication:** Native WebSocket API with custom React hooks

**Design Decisions:**
- Single-page application (SPA) architecture for responsive user experience
- Component-based architecture with reusable UI primitives from Shadcn/ui
- Custom WebSocket hook (`use-websocket.ts`) manages real-time device and app state synchronization
- Optimistic UI updates combined with WebSocket events for immediate feedback
- Path aliases (`@/`, `@shared/`) for clean imports and code organization

**Key Features:**
- Real-time device connection status monitoring
- Live app list updates from connected devices
- Toggle controls for app visibility and notification permissions
- Activity log streaming with type-based filtering (info, warning, success, error)
- Search and filter functionality for managing multiple apps
- Responsive design with mobile-first approach

### Backend Architecture

**Technology Stack:**
- **Runtime:** Node.js with TypeScript
- **Framework:** Express.js for HTTP server and API routes
- **WebSocket:** `ws` library for bidirectional real-time communication
- **Build System:** esbuild for fast server bundling with selective dependency bundling
- **Development:** tsx for TypeScript execution in development

**Design Decisions:**
- WebSocket-first architecture for low-latency bidirectional communication between web panel and Android devices
- Dual client management: separate connection pools for Android devices (Map keyed by deviceId) and web panels (Set)
- Broadcast pattern: device events are automatically relayed to all connected web panels
- RESTful API endpoints (`/api/*`) for initial data loading and CRUD operations
- In-memory connection tracking with database persistence for long-term storage

**Server Responsibilities:**
- Accept and manage WebSocket connections from both Android devices and web panels
- Route commands from web panel to specific Android devices via deviceId
- Broadcast device state changes (apps list, connection status) to all web panels
- Persist device metadata, app configurations, and activity logs to database
- Serve static frontend assets in production

**Communication Flow:**
1. Android device connects → sends device registration + installed apps list
2. Server stores device info → broadcasts to all web panels
3. Web panel sends command (e.g., hide app) → server routes to target device
4. Android device executes command → sends confirmation → server broadcasts update
5. Activity logs created for all significant events

### Data Storage

**Database:** PostgreSQL accessed via Neon serverless driver
**ORM:** Drizzle ORM with type-safe schema definitions

**Schema Design:**

1. **users table** - User authentication (currently basic, extensible for future auth)
   - id, username, password

2. **devices table** - Connected Android devices
   - deviceId (unique), deviceName, lastSeen, isConnected, createdAt
   - Tracks connection state and last activity timestamp

3. **apps table** - Applications installed on each device
   - deviceId (foreign key), packageName, label, category
   - isHidden, notificationsEnabled (control flags)
   - updatedAt for tracking configuration changes

4. **activityLogs table** - Audit trail and activity history
   - deviceId, type (info/warning/success/error), message, metadata (JSONB)
   - timestamp for chronological ordering

**Data Flow:**
- Android device sends app list → server upserts apps table → broadcasts to web panels
- Web panel modifies app settings → server updates database → sends command to device → logs activity
- Activity logs stream in real-time to web panels via WebSocket with fallback to REST API

**Rationale:**
- Foreign key from apps to devices ensures data integrity
- JSONB metadata field in activityLogs provides flexibility for varying log contexts
- Boolean flags (isHidden, notificationsEnabled) enable simple toggle operations
- Timestamp fields support activity monitoring and connection status tracking

## External Dependencies

### Core Framework Dependencies
- **@neondatabase/serverless** - Serverless PostgreSQL driver for Neon database
- **drizzle-orm** - Type-safe SQL ORM with schema validation
- **express** - Web server framework for REST API and static file serving
- **ws** - WebSocket library for real-time bidirectional communication
- **vite** - Frontend build tool and development server
- **react** & **react-dom** - UI framework

### UI Component Libraries
- **@radix-ui/react-*** - Headless accessible UI primitives (dialog, dropdown, popover, etc.)
- **tailwindcss** - Utility-first CSS framework
- **lucide-react** - Icon library
- **class-variance-authority** - Component variant management
- **framer-motion** - Animation library for UI transitions

### State Management & Data Fetching
- **@tanstack/react-query** - Async state management and caching
- **react-hook-form** - Form state and validation
- **zod** - Runtime type validation and schema definition
- **drizzle-zod** - Zod schema generation from Drizzle tables

### Development Tools
- **typescript** - Type safety across full stack
- **tsx** - TypeScript execution for Node.js
- **esbuild** - Fast JavaScript bundler for production builds
- **@replit/vite-plugin-*** - Replit-specific development plugins (cartographer, dev banner, runtime error modal)

### Database & Session Management
- **connect-pg-simple** - PostgreSQL session store (for future session management)
- **date-fns** - Date manipulation and formatting

### Build & Deployment
- Vite handles client-side bundling with code splitting
- esbuild bundles server code with selective dependency bundling (allowlist pattern)
- Static files served from `dist/public` in production
- Environment-based configuration via `DATABASE_URL` environment variable