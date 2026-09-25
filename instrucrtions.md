# Project Overview: Autonomous Venture Studio OS

## The Vision
Build a centralized OS (dashboard and backend orchestration) to autonomously build, manage, and scale multiple SaaS products. The user acts as the "CEO" managing a team of specialized AI Agents via a central dashboard. 

The first SaaS product to be integrated and managed by this system is **OptiFlow AI** (an AI-driven experimentation and A/B testing platform with edge computing and automated PR generation).

**IMPORTANT NOTE FOR CURSOR / CLAUDE CODE:** 
The architecture, workflows, and database schemas outlined in this document are conceptual drafts. You are highly encouraged to expand, correct, refactor, and optimize them as you see fit to ensure a robust, production-ready system. Treat this as a guiding vision, not a rigid constraint.

## Tech Stack & Multi-LLM Strategy
- **Frontend (CEO Dashboard):** Next.js (React) with Tailwind CSS
- **Backend (Orchestration & API):** Node.js / TypeScript 
- **Agent Orchestration:** LangGraph / LangChain (for strict state management, multi-agent cyclic flows, and reflection nodes)
- **Database (Relational):** PostgreSQL (for budgets, tasks, SaaS registry, approvals)
- **Database (Vector/Memory):** PostgreSQL with pgvector (for Agent organizational memory and RAG)
- **Containerization:** Docker
- **LLM Allocation:**
  - *Claude 3.5 Sonnet:* CTO & Dev Agents (for superior coding capabilities).
  - *GPT-4o:* CPO & CDO Agents (for complex logic, PRD generation, and UI/UX reasoning).
  - *Grok:* Market Researcher & CMO Agents (for real-time social media trend analysis and authentic organic copywriting).

## Continuous Learning & Memory Architecture
The system must be capable of self-improvement and outcome-based learning:
1. **Dual Memory System:** 
   - *Global Memory:* Cross-product technical learnings (e.g., "Next.js App Router best practices").
   - *Product Memory:* Product-specific insights (e.g., "OptiFlow users prefer X over Y").
2. **Self-Reflection Nodes:** LangGraph must include Evaluator/Critic nodes. Before an agent submits a task, it is evaluated. If it fails criteria, it loops back to the agent for correction.
3. **RAG Context Injection:** Before starting a task, agents query the pgvector DB to retrieve past mistakes and successful strategies related to the current task.

## System Architecture

### 1. The CEO Dashboard (Next.js)
- **Portfolio View:** High-level overview of managed SaaS products.
- **Product Drill-down:** Metrics, current active agents, budget consumption, MRR.
- **Agent Status Center:** Live view of agent activities.
- **Approval Center (Human-in-the-Loop):** A queue where agents pause and wait for CEO approval (e.g., "Approve CDO UI design," "Approve CMO budget").

### 2. The Agent Swarm (LangGraph Nodes)
- **Market & UX Researcher Agent (Grok):** Scrapes the web and Reddit/X for competitors and real user pain points. Validates ideas and feeds data-backed GTM insights.
- **Chief Design Officer (CDO) Agent (GPT-4o):** Generates wireframes/mockups, defines design systems, and ensures the Dev Agent implements pixel-perfect UIs.
- **CPO Agent (GPT-4o):** Analyzes requirements from the Researcher, writes PRDs, and prioritizes the backlog.
- **CTO Agent (Claude 3.5 Sonnet):** Defines tech stack, system architecture, and DB schemas based on the PRD.
- **Dev Agent (Claude 3.5 Sonnet):** The autonomous builder. Writes code, fixes compilation errors, and generates PRs.
- **CMO Agent (Grok):** 
  - Drives growth via organic channels (Facebook groups, Reddit, X).
  - Manages budget allocation between **Content Production** (e.g., AI video generation via HeyGen/Runway) and **Distribution**.
  - Analyzes CAC, LTV, and campaign ROI, feeding results back to the RAG memory for future improvement.

---

## Execution Plan for AI Assistant

Please execute this project step-by-step. Stop and ask for confirmation before moving to the next phase. **Remember: Expand or fix the schemas and structures below as you find necessary.**

### Phase 1: Foundation & Monorepo Setup
1. Initialize a monorepo setup (Turborepo) containing `apps/dashboard` (Next.js) and `apps/orchestrator` (Node.js).
2. Set up `docker-compose.yml` with PostgreSQL (with pgvector) and Redis.

### Phase 2: Core Database Schema (Draft - Please Optimize)
1. Create the Prisma/Drizzle schema with core entities:
   - `SaaSProduct` (id, name, status, budget, mrr)
   - `AgentTask` (id, productId, agentRole, description, status, requiredApproval)
   - `GlobalMemory` (id, agentRole, embedding, content, metadata)
   - `ProductMemory` (id, productId, agentRole, embedding, content, metadata)
2. Seed the database with the first `SaaSProduct`: "OptiFlow AI".

### Phase 3: LangGraph Orchestration & Learning Setup (Backend)
1. Initialize LangGraph in the Node.js backend.
2. Define the Agent State (Context, Current Task, Product ID, Approval Status, Memory Context).
3. Create the multi-agent cyclic flow: `Researcher -> CPO -> CDO -> CTO -> Dev`.
4. Implement the **Critic/Reflection Node**: Ensure agents evaluate their output against predefined criteria before proceeding.
5. Implement the **Human-in-the-loop interrupt**: Pause execution for `PENDING_APPROVAL` states.
6. Implement the **RAG Memory Injection**: Agents must query pgvector for past context before execution, and save outcomes post-execution.

### Phase 4: The CEO Dashboard (Frontend Next.js)
1. Build the layout (Sidebar, Dashboard, OptiFlow AI, Approvals).
2. Create the "SaaS Control Center" showing agent status and metrics.
3. Create the "Approval Inbox" to hit the backend API and resume LangGraph execution.

**Acknowledge this document, review the conceptual architecture, suggest any immediate database or flow improvements, and begin Phase 1.**