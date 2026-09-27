import type { FastifyInstance } from "fastify";
import type { Container } from "../container.js";
import { approveIntake, runIntakeTurn } from "../intake/service.js";

export function registerIntakeRoutes(app: FastifyInstance, c: Container) {
  app.post("/intake/turn", async (req) => runIntakeTurn(c, req.body));

  app.post("/intake/approve", async (req, reply) => {
    const created = await approveIntake(c, req.body);
    return reply.code(201).send(created);
  });
}
