import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { securityInterceptor } from './security.interceptor';

describe('securityInterceptor', () => {
  let client: HttpClient;
  let httpTesting: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withInterceptors([securityInterceptor])), provideHttpClientTesting()],
    });
    client = TestBed.inject(HttpClient);
    httpTesting = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpTesting.verify());

  it('adds credentials and a CSRF header to state-changing requests', () => {
    client.post('/api/auth/login', { email: 'patient@example.test', password: 'password' }).subscribe();

    const csrfRequest = httpTesting.expectOne((request) => request.url.endsWith('/api/auth/csrf'));
    expect(csrfRequest.request.method).toBe('GET');
    expect(csrfRequest.request.withCredentials).toBe(true);
    csrfRequest.flush({ token: 'signed-csrf-token' });

    const loginRequest = httpTesting.expectOne((request) => request.url.endsWith('/api/auth/login'));
    expect(loginRequest.request.withCredentials).toBe(true);
    expect(loginRequest.request.headers.get('X-CSRF-Token')).toBe('signed-csrf-token');
    loginRequest.flush({ user: { id: 1, role: 'patient' } });
  });

  it('sends credentials on safe requests without requesting a CSRF token', () => {
    client.get('/api/health').subscribe();
    const request = httpTesting.expectOne((candidate) => candidate.url.endsWith('/api/health'));
    expect(request.request.withCredentials).toBe(true);
    expect(request.request.headers.has('X-CSRF-Token')).toBe(false);
    request.flush({ status: 'ok' });
  });
});
