import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, shareReplay } from 'rxjs';
import { environment } from '../../environments/environment';

interface CsrfResponse {
  token: string;
}

@Injectable({ providedIn: 'root' })
export class CsrfService {
  private readonly http = inject(HttpClient);
  private tokenRequest?: Observable<CsrfResponse>;

  token(): Observable<CsrfResponse> {
    this.tokenRequest ??= this.http
      .get<CsrfResponse>(`${environment.apiUrl}/auth/csrf`, { withCredentials: true })
      .pipe(shareReplay({ bufferSize: 1, refCount: false }));
    return this.tokenRequest;
  }
}
