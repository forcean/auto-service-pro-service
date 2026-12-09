import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

/**
 * One login session. Tokens are stored as SHA-256 hashes (see hashToken),
 * never as the raw values sent to the client.
 */
@Schema({ collection: 'token' })
export class TokenEntity {
  @Prop({ type: String, index: true })
  publicId!: string;

  @Prop({ type: String, index: { unique: true, sparse: true } })
  accessTokenHash!: string;

  @Prop({ type: Date })
  accessTokenExpiresDt!: Date;

  @Prop({ type: Date })
  loginDt!: Date;

  @Prop({ type: String, index: { unique: true, sparse: true } })
  refreshTokenHash!: string;

  /** Absolute end of the session; MongoDB removes the row after this time. */
  @Prop({ type: Date })
  refreshTokenExpiresDt!: Date;

  @Prop({ type: Boolean })
  refreshFlag!: boolean;
}

export const TokenSchema = SchemaFactory.createForClass(TokenEntity);
TokenSchema.index({ refreshTokenExpiresDt: 1 }, { expireAfterSeconds: 0 });
