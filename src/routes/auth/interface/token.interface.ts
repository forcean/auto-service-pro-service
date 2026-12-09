export interface IAuthTokenResponse {
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresDt: string;
  refreshTokenExpiresDt: string;
}

/** Raw tokens of a session, as sent to the client. */
export interface ISessionTokens {
  accessToken: string;
  accessTokenExpiresDt: Date;
  refreshToken: string;
  refreshTokenExpiresDt: Date;
}

/** A stored session row. Tokens are hashes, never raw values. */
export interface ITokenRecord {
  publicId: string;
  accessTokenHash: string;
  accessTokenExpiresDt: Date;
  loginDt: Date;
  refreshTokenHash: string;
  refreshTokenExpiresDt: Date;
  refreshFlag: boolean;
}
