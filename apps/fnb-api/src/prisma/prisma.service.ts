import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    // Longer interactive transactions are only for the demo seed process.
    // The running API keeps Prisma defaults.
    super(
      process.env.SEED_MODE === '1'
        ? { transactionOptions: { maxWait: 20_000, timeout: 60_000 } }
        : undefined,
    );
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
