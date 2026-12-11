import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';

/** The fields of MongoDB's `hello` reply that tell the topology apart. */
export interface MongoHelloReply {
  setName?: string;
  msg?: string;
}

/** A replica set member, or a mongos router, can run transactions. */
export function supportsTransactions(hello: MongoHelloReply): boolean {
  return typeof hello.setName === 'string' || hello.msg === 'isdbgrid';
}

/**
 * Stock, billing, part issues and work orders all run in transactions, which
 * a standalone MongoDB rejects (F-016). Fail at startup instead of on the
 * first payment.
 */
@Injectable()
export class MongoTopologyCheck implements OnApplicationBootstrap {
  private readonly logger = new Logger(MongoTopologyCheck.name);

  constructor(
    @InjectConnection('autoservice') private readonly connection: Connection,
    private readonly config: ConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const hello = await this.readHello();
    if (supportsTransactions(hello)) return;

    const message =
      'MongoDB is a standalone server; transactions need a replica set ' +
      '(a one-node replica set or Atlas is enough)';
    const allowStandalone = this.config.get<boolean | string>(
      'MONGO_ALLOW_STANDALONE',
    );
    if (allowStandalone === true || allowStandalone === 'true') {
      this.logger.warn(
        `${message}. Continuing because MONGO_ALLOW_STANDALONE=true`,
      );
      return;
    }
    throw new Error(message);
  }

  private async readHello(): Promise<MongoHelloReply> {
    const db = this.connection.db;
    if (!db) throw new Error('MongoDB connection is not open');
    return db.admin().command({ hello: 1 }) as Promise<MongoHelloReply>;
  }
}
