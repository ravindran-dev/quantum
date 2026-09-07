#include <bits/stdc++.h>
using namespace std;

int n, m;
vector<int> dist;
int dr[4] = {-1, 1, 0, 0};
int dc[4] = {0, 0, -1, 1};

int id(int r, int c) {
    return r * m + c;
}

int bfs(int strength) {
    int N = n * m;
    vector<int> d(N, -1);
    queue<int> q;

    if (dist[0] < strength || dist[N - 1] < strength)
        return -1;

    q.push(0);
    d[0] = 1;

    while (!q.empty()) {
        int u = q.front();
        q.pop();

        if (u == N - 1)
            return d[u];

        int r = u / m;
        int c = u % m;

        for (int k = 0; k < 4; k++) {
            int nr = r + dr[k];
            int nc = c + dc[k];

            if (nr < 0 || nr >= n || nc < 0 || nc >= m)
                continue;

            int v = id(nr, nc);

            if (d[v] == -1 && dist[v] >= strength) {
                d[v] = d[u] + 1;
                q.push(v);
            }
        }
    }

    return -1;
}

int main() {
    
    int x;
    cin >> n >> m >> x;

    int N = n * m;
    dist.assign(N, -1);

    queue<int> q;

    
    for (int i = 0; i < x; i++) {
        int r, c;
        cin >> r >> c;

        r--;
        c--;

        int u = id(r, c);
        dist[u] = 0;
        q.push(u);
    }

    while (!q.empty()) {
        int u = q.front();
        q.pop();

        int r = u / m;
        int c = u % m;

        for (int k = 0; k < 4; k++) {
            int nr = r + dr[k];
            int nc = c + dc[k];

            if (nr < 0 || nr >= n || nc < 0 || nc >= m)
                continue;

            int v = id(nr, nc);

            if (dist[v] == -1) {
                dist[v] = dist[u] + 1;
                q.push(v);
            }
        }
    }

    int low = 0;
    int high = n + m;
    int best = -1;

    
    while (low <= high) {
        int mid = (low + high) / 2;

        if (bfs(mid) != -1) {
            best = mid;
            low = mid + 1;
        } else {
            high = mid - 1;
        }
    }

    if (best == -1) {
        cout <<-1 << " " << -1 <<endl;
    } else {
        cout << best << " " << bfs(best) <<endl;
    }

    return 0;
}