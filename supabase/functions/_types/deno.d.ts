declare namespace Deno {
  export const env: {
    get(key: string): string | undefined;
    toObject(): Record<string, string>;
  };

  export function serve(
    handler: (req: Request) => Response | Promise<Response>
  ): { finished: Promise<void>; shutdown(): Promise<void> };
  export function serve(
    options: Record<string, unknown>,
    handler: (req: Request) => Response | Promise<Response>
  ): { finished: Promise<void>; shutdown(): Promise<void> };
}

declare module 'npm:@supabase/supabase-js@2.49.4' {
  export interface PostgrestError {
    message: string;
    details?: string;
    hint?: string;
    code?: string;
  }

  export interface PostgrestResponse<T = any> {
    data: T | null;
    error: PostgrestError | null;
    count?: number | null;
    status?: number;
    statusText?: string;
  }

  export interface PostgrestFilterBuilder<T = any> extends PromiseLike<PostgrestResponse<T>> {
    select(columns?: string): PostgrestFilterBuilder<T>;
    eq(column: string, value: unknown): PostgrestFilterBuilder<T>;
    neq(column: string, value: unknown): PostgrestFilterBuilder<T>;
    gt(column: string, value: unknown): PostgrestFilterBuilder<T>;
    gte(column: string, value: unknown): PostgrestFilterBuilder<T>;
    lt(column: string, value: unknown): PostgrestFilterBuilder<T>;
    lte(column: string, value: unknown): PostgrestFilterBuilder<T>;
    like(column: string, pattern: string): PostgrestFilterBuilder<T>;
    ilike(column: string, pattern: string): PostgrestFilterBuilder<T>;
    is(column: string, value: null | boolean): PostgrestFilterBuilder<T>;
    in(column: string, values: readonly unknown[]): PostgrestFilterBuilder<T>;
    not(column: string, operator: string, value: unknown): PostgrestFilterBuilder<T>;
    order(
      column: string,
      options?: { ascending?: boolean; nullsFirst?: boolean }
    ): PostgrestFilterBuilder<T>;
    limit(count: number): PostgrestFilterBuilder<T>;
    range(from: number, to: number): PostgrestFilterBuilder<T>;
    single(): PromiseLike<PostgrestResponse<any>>;
    maybeSingle(): PromiseLike<PostgrestResponse<any>>;
  }

  export interface PostgrestQueryBuilder {
    select(columns?: string): PostgrestFilterBuilder<any[]>;
    insert(
      values: Record<string, unknown> | Record<string, unknown>[]
    ): PostgrestFilterBuilder<any>;
    update(values: Record<string, unknown>): PostgrestFilterBuilder<any>;
    upsert(
      values: Record<string, unknown> | Record<string, unknown>[],
      options?: { onConflict?: string; ignoreDuplicates?: boolean }
    ): PostgrestFilterBuilder<any>;
    delete(): PostgrestFilterBuilder<any>;
  }

  export interface SupabaseUser {
    id: string;
    email?: string;
    [key: string]: any;
  }

  export interface SupabaseClient {
    from(relation: string): PostgrestQueryBuilder;
    auth: {
      getUser(jwt?: string): Promise<{
        data: { user: SupabaseUser | null };
        error: { message: string; status?: number } | null;
      }>;
    };
  }

  export function createClient(
    supabaseUrl: string,
    supabaseKey: string,
    options?: Record<string, unknown>
  ): SupabaseClient;
}
