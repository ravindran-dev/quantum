#include <bits/stdc++.h>
using namespace std;

int main() {
    int t;
    cin>>t;
    while(t--){
        int n,k;
        cin>>n>>k;
        string s;
        cin>>s;
        if (n == k) {
            cout << string(n, '-') << '\n';
            continue;
        }
        int cnt0 = count(s.begin(), s.end(), '0');
        int cnt2 = count(s.begin(), s.end(), '2');
        int lminm=cnt0;
        int lmaxm=cnt2+cnt0;
        int a=lminm+1;
        int b=lmaxm+(n-k);
        int c=lmaxm+1;
        int d=lminm+(n-k);
        string ans(n,'?');
        for (int i=1;i<=n;i++){
            if (c<=i && i<=d){
                ans[i-1]='+';
            } else if (i<a || i>b){
                ans[i-1]='-';
            } 
        }
        cout<<ans<<endl;
    }
}