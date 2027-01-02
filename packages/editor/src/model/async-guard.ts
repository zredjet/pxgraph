// 単調増加トークンによる非同期要求の世代管理（古い遅延応答の破棄用・純 TS）。

export class AsyncRequestGate {
  private token = 0;

  /** 新しい要求世代を発行し、以前の未完了要求をすべて無効化する。 */
  begin(): number {
    this.token += 1;
    return this.token;
  }

  /** 進行中の全要求を無効化する（アンマウント・画面切替・キャンセル時）。 */
  invalidate(): void {
    this.token += 1;
  }

  /** 指定トークンが現在の最新世代かを判定する（成功・失敗・finally すべての状態更新ガードに使用）。 */
  isCurrent(token: number): boolean {
    return token === this.token;
  }

  get currentToken(): number {
    return this.token;
  }
}
