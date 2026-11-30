import { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { switchMap } from 'rxjs';
import { CsrfService } from './csrf.service';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export const securityInterceptor: HttpInterceptorFn = (request, next) => {
  const credentialedRequest = request.clone({ withCredentials: true });
  if (SAFE_METHODS.has(request.method.toUpperCase())) return next(credentialedRequest);

  return inject(CsrfService).token().pipe(
    switchMap(({ token }) => next(credentialedRequest.clone({ setHeaders: { 'X-CSRF-Token': token } }))),
  );
};
