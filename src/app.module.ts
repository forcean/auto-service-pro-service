import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { RouteModule } from './routes/route.module';
import { MongooseModule } from '@nestjs/mongoose';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { RepositoryModule } from './repository/repository.module';
import { AuthMiddleware } from './core/middleware/auth.middleware';
import { APP_GUARD } from '@nestjs/core';
import { AuditLogModule } from './common/audit/audit-log.module';
import { PermissionsGuard } from './common/permission/permission.guard';
import { AuthenticationGuard } from './common/auth/authentication.guard';
import { RolePermissionsService } from './common/permission/role-permissions.service';
import { validateEnvironment } from './config/env.validation';
import { MongoTopologyCheck } from './config/mongo-topology.check';
import { HealthModule } from './routes/health/health.module';

@Module({
  imports: [
    // F-051: refuse to start with missing or malformed settings.
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnvironment }),
    MongooseModule.forRootAsync({
      connectionName: 'autoservice',
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        uri: config.getOrThrow<string>('MONGO_URI'),
      }),
    }),
    HealthModule,
    RouteModule,
    AuditLogModule,
    RepositoryModule,
  ],
  controllers: [],
  providers: [
    RolePermissionsService,
    MongoTopologyCheck,
    // Global guards run in this order: sign-in first, then permissions.
    {
      provide: APP_GUARD,
      useClass: AuthenticationGuard,
    },
    {
      provide: APP_GUARD,
      useClass: PermissionsGuard,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(AuthMiddleware).forRoutes('*');
  }
}
